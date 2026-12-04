import { rm } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import {
	activateDeployment,
	appendLog,
	createDeploymentEvent,
	deleteDeploymentAndLogs,
	deleteRoutesByDeployment,
	getDeploymentById,
	getProjectById,
	getProjectGitToken,
	getServerById,
	listAllDatabases,
	listDeployments,
	listEnvironmentVariablesForDeploy,
	listVolumes,
	recordDeploymentCancellation,
	recordDeploymentFailure,
	resolveDeploymentEnvironmentId,
	updateDeploymentCommitSha,
	updateDeploymentStatus,
} from "../db/repo";
import { deployments } from "../db/schema";
import { config } from "../utils/config";
import { dockerBin } from "../utils/docker-bin";
import { CANCELLED_FAILURE_REASON } from "../utils/failure-outcome";
import { ensureProjectDashboard } from "../utils/grafana";
import {
	buildRawCompose,
	buildWithCompose,
	deriveComposeProjectName,
	destroyComposeStack,
	findComposeFilePath,
} from "./compose";
import { deployComposeStack } from "./compose-deploy";
import { ensureComposeVariables } from "./compose-vars";
import { summarizeDeploymentError } from "./deployment-errors";
import { buildWithDockerfile } from "./dockerfile";
import { logBus } from "./log-bus";
import { resolveMountVolumes } from "./mounts";
import { acquireProjectLock } from "./project-lock";
import { DeploymentQueue } from "./queue";
import { buildWithRailpack, CancelledError } from "./railpack";
import { ensureRegistryLogin, pullImage } from "./registry";
import { cleanupFailedDeployment, deployContainer, ensureContainerRunning, reloadCaddy, tryRun } from "./runtime";
import { cleanupWorkspace, getHeadSha, prepareSourceWorkspace, prepareUploadWorkspace } from "./source";
import { supersedeRunningDeployments } from "./supersede";

const now = () =>
	new Date()
		.toISOString()
		.replace("T", " ")
		.replace(/\.\d{3}Z$/, "");

const emitLog = async (deploymentId: string, stage: "build" | "deploy" | "system", message: string) => {
	const timestamp = now();
	const saved = await appendLog(deploymentId, stage, message);
	logBus.publish({
		deploymentId,
		sequence: saved.sequence,
		stage,
		message,
		timestamp,
	});
};

export class PipelineOrchestrator {
	private queue: DeploymentQueue;
	private started = false;
	private abortControllers = new Map<string, AbortController>();

	constructor() {
		this.queue = new DeploymentQueue();
	}

	private async checkCancelled(deploymentId: string) {
		const dep = await getDeploymentById(deploymentId);
		if (dep?.status === "failed") {
			throw new CancelledError();
		}
	}

	startWorker() {
		if (this.started) return;
		this.started = true;
		this.queue
			.start(async (deploymentId) => {
				return this.runDeployment(deploymentId);
			})
			.catch((error) => console.error("Queue worker failed", error));
	}

	enqueue(deploymentId: string) {
		this.queue.enqueue(deploymentId).catch((error) => console.error("Queue enqueue failed", error));
	}

	async cancelDeployment(deploymentId: string) {
		const deployment = await getDeploymentById(deploymentId);
		if (!deployment) return;
		if (deployment.status !== "pending" && deployment.status !== "building") return;

		const controller = this.abortControllers.get(deploymentId);
		if (controller) {
			controller.abort();
			this.abortControllers.delete(deploymentId);
		}

		await Promise.all([
			this.queue.remove(deploymentId),
			recordDeploymentCancellation({
				deploymentId,
				reason: CANCELLED_FAILURE_REASON,
				source: "pipeline",
			}),
			appendLog(deploymentId, "system", "Deployment cancelled by user"),
		]);
		logBus.publish({
			deploymentId,
			sequence: 0,
			stage: "system",
			message: "Deployment cancelled by user",
			timestamp: now(),
		});
	}

	async deleteDeployment(deploymentId: string) {
		const deployment = await getDeploymentById(deploymentId);
		if (!deployment) return;

		await this.queue.remove(deploymentId);

		const project = deployment.projectId ? await getProjectById(deployment.projectId) : null;

		if (project?.buildType === "compose") {
			const stackName =
				project.composeMode === "raw" ? deployment.containerName || `deploy-${deploymentId}` : `deploy-${deploymentId}`;
			await destroyComposeStack(stackName).catch((e) =>
				console.warn(`[Pipeline] Compose teardown failed for ${deploymentId}:`, e),
			);
		} else {
			if (deployment.containerName) {
				await tryRun("docker", ["stop", "-t", "5", deployment.containerName]);
				await tryRun("docker", ["rm", "-f", deployment.containerName]);
			}

			if (deployment.imageTag && deployment.sourceType !== "image") {
				await tryRun("docker", ["rmi", "-f", deployment.imageTag]);
			}
		}

		const slug = (project?.name || deployment.projectId || deploymentId)
			.toLowerCase()
			.replace(/[^a-z0-9-]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 63);
		const routeFile = join(config.caddyRoutesDir, `${slug}.caddy`);
		await rm(routeFile, { force: true }).catch(() => {});
		const { getIngressServer, removeIngressRouteFile } = await import("../utils/ingress");
		const ingressServer = await getIngressServer();
		if (ingressServer && ingressServer.id !== "local") {
			const { baseDomainFor } = await import("../utils/routes");
			await removeIngressRouteFile(ingressServer, {
				hostname: `${slug}.${baseDomainFor()}`,
				routeFile: `${slug}.caddy`,
			});
		}
		await deleteRoutesByDeployment(deploymentId);

		await deleteDeploymentAndLogs(deploymentId);
	}

	async reconcileState() {
		console.log("Reconciling deployment state...");

		const deployments = await listDeployments();
		const running = deployments.filter((d) => d.status === "running");
		for (const deployment of running) {
			if (deployment.containerName) {
				console.log(`Ensuring container ${deployment.containerName} is running`);
				await ensureContainerRunning(deployment.containerName);
			}
		}

		const resumable = deployments
			.filter((d) => d.status === "pending" || d.status === "building" || d.status === "deploying")
			.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
		if (resumable.length > 0) {
			console.log(`Requeuing ${resumable.length} deployments after restart`);
			for (const deployment of resumable) {
				await emitLog(deployment.id, "system", `Resuming deployment after restart (status was ${deployment.status})`);
				this.enqueue(deployment.id);
			}
		}
		try {
			await reloadCaddy();
			console.log("Caddy reloaded during reconciliation");
		} catch {
			console.log("Caddy not ready for reload during reconciliation");
		}

		const databases = await listAllDatabases();
		const runningDbs = databases.filter((d) => d.status === "running");
		for (const db of runningDbs) {
			console.log(`Ensuring database container ${db.internalHost} is running`);
			await ensureContainerRunning(db.internalHost);
		}
	}

	private slugify(s: string) {
		return s
			.toLowerCase()
			.replace(/[^a-z0-9-]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 63);
	}

	private async resolveImageTag(deployment: Deployment): Promise<string> {
		if (deployment.sourceType === "image") return deployment.sourceRef;
		const slug = deployment.projectId
			? this.slugify((await getProjectById(deployment.projectId))?.name ?? deployment.id)
			: deployment.id;
		return `${slug}-${deployment.id.slice(0, 8)}:latest`;
	}

	private async runDeployment(deploymentId: string): Promise<boolean> {
		const deployment = await getDeploymentById(deploymentId);
		if (!deployment) return true;
		if (deployment.status === "failed") return true;

		const controller = new AbortController();
		this.abortControllers.set(deploymentId, controller);

		let workspacePath = "";
		let imageTag: string | undefined;
		let projectName: string | undefined;
		let project: import("../../types").Project | null = null;
		let deployed = false;
		let resolvedCommitSha: string | null = deployment.commitSha ?? null;
		let targetServer: import("../../types").Server | null = null;
		let runtimeContainerName = "";
		let releaseProjectLock: (() => void) | null = null;

		try {
			await emitLog(deploymentId, "system", "Deployment enqueued");

			imageTag = await this.resolveImageTag(deployment);

			project = deployment.projectId ? await getProjectById(deployment.projectId) : null;

			targetServer = project?.serverId ? await getServerById(project.serverId) : null;

			if (deployment.projectId) {
				releaseProjectLock = await acquireProjectLock(deployment.projectId);
				await this.checkCancelled(deploymentId);
			}

			if (project?.cancelOlderDeployments && deployment.projectId) {
				const siblings = await listDeployments(deployment.projectId);
				for (const sibling of siblings) {
					if (sibling.id === deploymentId) continue;
					if (sibling.status !== "pending" && sibling.status !== "building" && sibling.status !== "deploying") continue;
					await recordDeploymentCancellation({
						deploymentId: sibling.id,
						reason: "Cancelled because a newer deployment was queued",
						source: "pipeline",
					}).catch(() => {});
					await emitLog(sibling.id, "system", `Deployment cancelled by newer deployment ${deploymentId.slice(0, 8)}`);
				}
			}

			const registryId =
				project?.registryId ??
				(deployment.sourceType === "image"
					? await (await import("../db/repo/registries")).findRegistryForImage(deployment.sourceRef)
					: null);
			await ensureRegistryLogin(registryId, targetServer, async (line) => emitLog(deploymentId, "build", line));
			const environmentId = deployment.projectId
				? await resolveDeploymentEnvironmentId(deployment.projectId, deployment.environmentId)
				: null;

			if (deployment.sourceType !== "image") {
				await this.checkCancelled(deploymentId);
				await updateDeploymentStatus(deploymentId, "building", { failureReason: null });
				await createDeploymentEvent({
					deploymentId,
					type: "started",
					message: "Deployment started",
				});

				if (deployment.sourceType === "git") {
					const commitLabel = deployment.commitSha
						? ` (commit ${deployment.commitSha.slice(0, 7)})`
						: deployment.branch
							? ` (branch ${deployment.branch})`
							: "";
					await emitLog(deploymentId, "build", `Cloning git repository: ${deployment.sourceRef}${commitLabel}`);
					workspacePath = await prepareSourceWorkspace(
						deploymentId,
						deployment.sourceRef,
						deployment.branch ?? undefined,
						deployment.commitSha ?? undefined,
						deployment.projectId ? await getProjectGitToken(deployment.projectId).catch(() => null) : null,
						project?.gitProvider,
						project
							? {
									cloneMode: project.gitCloneMode,
									submodules: project.gitSubmodules,
									lfs: project.gitLfs,
								}
							: undefined,
					);
					const sha = await getHeadSha(workspacePath);
					if (sha) {
						resolvedCommitSha = sha;
						await updateDeploymentCommitSha(deploymentId, sha);
						await emitLog(deploymentId, "build", `Commit: ${sha.slice(0, 7)}`);
					}
				} else {
					await emitLog(deploymentId, "build", `Extracting archive: ${deployment.sourceRef}`);
					workspacePath = await prepareUploadWorkspace(deploymentId, deployment.sourceRef, deployment.projectId);
				}

				await this.checkCancelled(deploymentId);

				await emitLog(deploymentId, "build", `Source prepared at: ${workspacePath}`);
				const cacheKey = deployment.projectId || deploymentId;
				const envVarRows = deployment.projectId
					? await listEnvironmentVariablesForDeploy(deployment.projectId, environmentId ?? undefined)
					: [];
				if (project?.buildType === "compose") {
					if (project.composeMode === "raw") {
						await emitLog(
							deploymentId,
							"build",
							"Raw mode: project environment variables are not injected; the compose file is the contract",
						);
						await buildRawCompose(
							workspacePath,
							async (line) => {
								await emitLog(deploymentId, "build", line);
							},
							project?.sourceDir,
							controller.signal,
						);
					} else {
						const envMap = await ensureComposeVariables({
							workspacePath,
							sourceDir: project?.sourceDir,
							projectId: deployment.projectId ?? "",
							environmentId: environmentId ?? undefined,
							providedRows: envVarRows,
							onLog: async (line) => {
								await emitLog(deploymentId, "build", line);
							},
						});
						await buildWithCompose(
							workspacePath,
							`deploy-${deploymentId}`,
							async (line) => {
								await emitLog(deploymentId, "build", line);
							},
							project?.sourceDir,
							envMap,
							controller.signal,
						);
					}
				} else if (project?.buildType === "dockerfile") {
					const buildRows = envVarRows.filter((v) => v.scope !== "runtime");
					const projectBuildArgs = Object.entries(project.buildArgs ?? {}).map(([key, value]) => ({
						key,
						value,
					}));
					await buildWithDockerfile(
						workspacePath,
						imageTag,
						async (line) => {
							await emitLog(deploymentId, "build", line);
						},
						{
							dockerfilePath: project.dockerfilePath,
							target: project.dockerTarget,
							buildArgs: [...buildRows.map((v) => ({ key: v.key, value: v.value })), ...projectBuildArgs],
							addHosts: project.addHosts,
							sourceCommit: resolvedCommitSha,
							sourceDir: project.sourceDir,
							server: targetServer,
							signal: controller.signal,
							clearCache: deployment.clearCache || project.buildCachePolicy === "no-cache",
						},
					);
				} else {
					const buildRows = envVarRows.filter((v) => v.scope !== "runtime");
					await buildWithRailpack(
						workspacePath,
						imageTag,
						async (line) => {
							await emitLog(deploymentId, "build", line);
						},
						{
							cacheKey,
							sourceDir: project?.sourceDir,
							projectType: project?.projectType,
							buildCommand: project?.buildCommand,
							installCommand: project?.installCommand,
							outputDir: project?.outputDir,
							startCommand: project?.startCommand,
							environmentVariables: buildRows,
							sourceCommit: resolvedCommitSha,
							signal: controller.signal,
							clearCache: deployment.clearCache || project?.buildCachePolicy === "no-cache",
							server: targetServer,
						},
					);
				}
			} else {
				await emitLog(deploymentId, "build", `Using image ${imageTag}`);
				await pullImage(imageTag, project?.imagePullPolicy ?? "always", targetServer, async (line) =>
					emitLog(deploymentId, "build", line),
				);
			}

			await createDeploymentEvent({
				deploymentId,
				type: "build_completed",
				message: `Image built: ${imageTag}`,
			});

			await this.checkCancelled(deploymentId);

			await updateDeploymentStatus(deploymentId, "deploying", { imageTag });
			await emitLog(deploymentId, "deploy", "Starting container deployment");

			await this.checkCancelled(deploymentId);

			let envVars: Record<string, string> | undefined;
			let envVarRows: { key: string; value: string; scope: string }[] = [];
			const rawCompose = project?.buildType === "compose" && project.composeMode === "raw";
			if (deployment.projectId) {
				const rows = await listEnvironmentVariablesForDeploy(deployment.projectId, environmentId ?? undefined);
				if (rows.length > 0) {
					envVarRows = rows;
					envVars = {};
					for (const v of rows) {
						if (v.scope !== "build") envVars[v.key] = v.value;
					}
					if (rawCompose) {
						envVars = undefined;
						envVarRows = [];
					} else {
						await emitLog(
							deploymentId,
							"deploy",
							`Injecting ${Object.keys(envVars).length} runtime environment variables`,
						);
					}
				}
			}

			let volumes:
				| {
						hostPath?: string;
						volumeName?: string;
						mountPath: string;
						readOnly?: boolean;
				  }[]
				| undefined;
			if (deployment.projectId) {
				const vols = await listVolumes(deployment.projectId);
				if (vols.length > 0) {
					volumes = vols.map((v) => ({
						volumeName: v.dockerVolumeName ?? `vol-${v.id.slice(0, 12)}`,
						mountPath: v.mountPath,
					}));
				}
				const mountVolumes = await resolveMountVolumes({
					projectId: deployment.projectId,
					environmentId: environmentId ?? undefined,
					server: targetServer,
					onLog: async (line) => {
						await emitLog(deploymentId, "deploy", line);
					},
				});
				if (mountVolumes.length > 0) {
					volumes = [...(volumes ?? []), ...mountVolumes];
				}
				if (volumes?.length) {
					await emitLog(deploymentId, "deploy", `Mounting ${volumes.length} persistent volume(s)`);
				}
			}

			let oldContainerName: string | undefined;
			let oldDeploymentId: string | undefined;
			if (deployment.projectId) {
				const all = await listDeployments(deployment.projectId);
				const prev = all.find(
					(d) => d.projectId === deployment.projectId && d.status === "running" && d.id !== deploymentId,
				);
				if (prev?.containerName) {
					oldContainerName = prev.containerName;
					oldDeploymentId = prev.id;
					await emitLog(
						deploymentId,
						"deploy",
						`Found existing deployment ${prev.id} (${oldContainerName}) for zero-downtime swap`,
					);
				}
			}

			await this.checkCancelled(deploymentId);

			let cpuLimit: number | null | undefined;
			let memoryLimitMb: number | null | undefined;
			let appPort: number | null | undefined;
			if (project) {
				projectName = project.name;
				cpuLimit = project.cpuLimit;
				memoryLimitMb = project.memoryLimitMb;
				appPort = project.port;
			}

			let runtimeLiveUrl = "";

			const { runPostDeployCommand, runPreDeployCommand } = await import("./runtime");
			if (project?.preDeployCommand && project.buildType !== "compose") {
				await runPreDeployCommand(imageTag, project.preDeployCommand, {
					envVars,
					server: targetServer,
					onLog: async (line) => emitLog(deploymentId, "deploy", line),
				});
			}

			let postDeployTarget: string | undefined;
			if (project?.buildType === "compose") {
				const composeRuntime = await deployComposeStack({
					workspacePath,
					deploymentId,
					projectId: project.id,
					projectName: project.name,
					sourceDir: project.sourceDir,
					composeService: project.composeService,
					composePort: project.composePort,
					composeServicesJson: (project as any).composeServices,
					composeMode: rawCompose ? "raw" : "managed",
					composeNetworks: project.composeNetworks ?? [],
					server: targetServer,
					oldDeploymentId,
					oldStackName: oldContainerName,
					envVars,
					envVarRows,
					signal: controller.signal,
					onLog: async (line) => {
						await emitLog(deploymentId, "deploy", line);
					},
				});
				runtimeContainerName = composeRuntime.containerName;
				runtimeLiveUrl = composeRuntime.liveUrl ?? "";
				postDeployTarget = composeRuntime.primaryContainer ?? composeRuntime.containerName;
			} else {
				const runtime = await deployContainer(
					deploymentId,
					imageTag,
					async (line) => {
						await emitLog(deploymentId, "deploy", line);
					},
					{
						projectId: deployment.projectId || undefined,
						projectName,
						baseDomain: project?.baseDomain,
						oldContainerName,
						oldDeploymentId,
						envVars,
						volumes,
						cpuLimit,
						memoryLimitMb,
						appPort: appPort ?? undefined,
						healthCheck: project?.healthCheck,
						restartPolicy: project?.restartPolicy,
						restartMaxRetries: project?.restartMaxRetries,
						stopGracePeriodSeconds: project?.stopGracePeriodSeconds,
						maintenanceEnabled: project?.maintenanceEnabled,
						maintenanceMessage: project?.maintenanceMessage,
						customRunOptions: project?.customRunOptions,
						targetServer,
					},
				);
				runtimeContainerName = runtime.containerName;
				runtimeLiveUrl = runtime.liveUrl;
				postDeployTarget = runtime.containerName;
			}

			await this.checkCancelled(deploymentId);

			if (project?.postDeployCommand && postDeployTarget) {
				await runPostDeployCommand(postDeployTarget, project.postDeployCommand, {
					server: targetServer,
					onLog: async (line) => emitLog(deploymentId, "deploy", line),
				});
			}

			deployed = true;

			const activated = await activateDeployment(deploymentId, {
				imageTag,
				containerName: runtimeContainerName,
				liveUrl: runtimeLiveUrl,
				failureReason: null,
			});
			if (!activated) {
				await emitLog(deploymentId, "system", "Deployment is no longer active; removing started container");
				await this.removeStartedContainer(project, runtimeContainerName, deploymentId, targetServer).catch(() => {});
				return true;
			}

			if (projectName) {
				(await import("../monitoring/notifications"))
					.sendEventNotification("deployment_succeeded", {
						title: `Deployment succeeded: ${projectName}`,
						message: `Deployment ${deploymentId.slice(0, 8)} is running.`,
						projectName,
						url: runtimeLiveUrl,
					})
					.catch(() => {});
			}

			if (projectName) {
				const dashSlug = projectName
					.toLowerCase()
					.replace(/[^a-z0-9-]+/g, "-")
					.replace(/^-+|-+$/g, "")
					.slice(0, 63);
				const containerRegex = `${dashSlug}-.*`;
				ensureProjectDashboard(deployment.projectId!, projectName, containerRegex).catch((e) =>
					console.warn("[Pipeline] Grafana dashboard creation failed:", e),
				);
			}

			if (deployment.projectId) {
				await supersedeRunningDeployments({
					projectId: deployment.projectId,
					currentDeploymentId: deploymentId,
					keepContainerName: runtimeContainerName,
					compose: project?.buildType === "compose",
					targetServer,
					onLog: (id, message) => emitLog(id, "system", message),
				});
			}

			await emitLog(deploymentId, "system", "Deployment is running");
			await createDeploymentEvent({
				deploymentId,
				type: "deployed",
				message: "Containers started",
			});
			return true;
		} catch (error) {
			if (error instanceof CancelledError) {
				if (runtimeContainerName) {
					await emitLog(deploymentId, "system", "Cleaning up container from cancelled deployment").catch(() => {});
					await this.removeStartedContainer(project, runtimeContainerName, deploymentId, targetServer).catch(() => {});
				}
				return true;
			}
			const message = summarizeDeploymentError(error);
			console.error(`[Orchestrator] Deployment ${deploymentId} failed:`, error);
			await emitLog(deploymentId, "system", `Deployment failed: ${message}`);
			await recordDeploymentFailure({ deploymentId, reason: message, source: "pipeline" });

			if (!deployed) {
				await emitLog(deploymentId, "system", "Cleaning up Docker resources from failed deployment");
				if (project?.buildType === "compose") {
					if (project.composeMode === "raw" && workspacePath) {
						try {
							const composeFile = findComposeFilePath(workspacePath, project.sourceDir);
							if (composeFile) {
								const { readFile } = await import("node:fs/promises");
								const rawName = deriveComposeProjectName(composeFile, await readFile(composeFile, "utf8"));
								await destroyComposeStack(rawName).catch(() => {});
							}
						} catch {}
					} else {
						await destroyComposeStack(`deploy-${deploymentId}`).catch((e) =>
							console.warn(`[Cleanup] Failed to tear down compose stack for ${deploymentId}:`, e),
						);
					}
				} else {
					await cleanupFailedDeployment(
						deploymentId,
						deployment.sourceType === "image" ? undefined : imageTag,
						projectName,
						deployment.projectId,
					).catch((e) => console.warn(`[Cleanup] Failed to clean deployment ${deploymentId}:`, e));
				}
			}

			if (deployment.projectId) {
				try {
					const dbs = await listAllDatabases(deployment.projectId);
					for (const db of dbs) {
						if (db.status !== "running") continue;
						await ensureContainerRunning(db.internalHost);
					}
				} catch (dbErr) {
					console.error(`[Orchestrator] DB reconcile failed for ${deploymentId}:`, dbErr);
				}
			}
			return false;
		} finally {
			this.abortControllers.delete(deploymentId);
			if (releaseProjectLock) releaseProjectLock();
			try {
				if (workspacePath) await cleanupWorkspace(workspacePath);
			} catch {
				// cleanup failures must never mask the deployment result
			}
		}
	}

	private async removeStartedContainer(
		project: import("../../types").Project | null,
		containerName: string,
		deploymentId: string,
		server: import("../../types").Server | null,
	) {
		if (!containerName) return;
		if (project?.buildType === "compose") {
			await destroyComposeStack(`deploy-${deploymentId}`).catch(() => {});
			return;
		}
		await tryRun(dockerBin, ["stop", "-t", "10", containerName], server);
		await tryRun(dockerBin, ["rm", "-f", containerName], server);
	}

	async rollbackTo(targetDeploymentId: string): Promise<void> {
		const target = await getDeploymentById(targetDeploymentId);
		if (!target?.imageTag || !target.projectId) {
			throw new Error("Invalid rollback target: missing image or project");
		}

		const proj = await getProjectById(target.projectId);
		if (proj?.buildType === "compose") {
			throw new Error("Rollback is not supported for Docker Compose deployments");
		}
		const projectServer = proj?.serverId ? await getServerById(proj.serverId) : null;
		const _slug = proj ? this.slugify(proj.name) : target.id;

		const all = await listDeployments(target.projectId);
		const current = all.find((d) => d.status === "running" && d.id !== targetDeploymentId);

		await updateDeploymentStatus(targetDeploymentId, "deploying");
		await emitLog(targetDeploymentId, "system", `Rolling back to this version (image: ${target.imageTag})`);

		try {
			if (target.containerName) {
				await emitLog(targetDeploymentId, "deploy", `Removing old container: ${target.containerName}`);
				const { dockerBin } = await import("../utils/docker-bin");
				await tryRun(dockerBin, ["rm", "-f", target.containerName], projectServer);
			}

			let envVars: Record<string, string> | undefined;
			const rollbackEnvironmentId = await resolveDeploymentEnvironmentId(target.projectId, target.environmentId);
			const vars = (
				await listEnvironmentVariablesForDeploy(target.projectId, rollbackEnvironmentId ?? undefined)
			).filter((v) => v.scope !== "build");
			if (vars.length > 0) {
				envVars = {};
				for (const v of vars) envVars[v.key] = v.value;
			}

			let volumes:
				| {
						hostPath?: string;
						volumeName?: string;
						mountPath: string;
						readOnly?: boolean;
				  }[]
				| undefined;
			const vols = await listVolumes(target.projectId);
			if (vols.length > 0) {
				volumes = vols.map((v) => ({
					volumeName: v.dockerVolumeName ?? `vol-${v.id.slice(0, 12)}`,
					mountPath: v.mountPath,
				}));
			}
			const mountVolumes = await resolveMountVolumes({
				projectId: target.projectId,
				environmentId: rollbackEnvironmentId ?? undefined,
				server: projectServer,
			});
			if (mountVolumes.length > 0) {
				volumes = [...(volumes ?? []), ...mountVolumes];
			}

			const runtime = await deployContainer(
				targetDeploymentId,
				target.imageTag,
				async (line) => {
					await emitLog(targetDeploymentId, "deploy", line);
				},
				{
					projectId: target.projectId,
					projectName: proj?.name,
					oldContainerName: current?.containerName || undefined,
					oldDeploymentId: current?.id,
					envVars,
					volumes,
					cpuLimit: proj?.cpuLimit,
					memoryLimitMb: proj?.memoryLimitMb,
					healthCheck: proj?.healthCheck,
					restartPolicy: proj?.restartPolicy,
					restartMaxRetries: proj?.restartMaxRetries,
					stopGracePeriodSeconds: proj?.stopGracePeriodSeconds,
					customRunOptions: proj?.customRunOptions,
					targetServer: projectServer,
				},
			);

			await updateDeploymentStatus(targetDeploymentId, "running", {
				containerName: runtime.containerName,
				liveUrl: runtime.liveUrl,
			});

			const { getDb } = await import("../db/client");
			const db = await getDb();
			await db.update(deployments).set({ failureReason: null }).where(eq(deployments.id, targetDeploymentId)).execute();

			if (current) {
				await updateDeploymentStatus(current.id, "inactive", {
					failureReason: `Superseded by rollback to ${targetDeploymentId.slice(0, 8)}`,
				});
				await emitLog(current.id, "system", `Marked inactive (rolled back to ${targetDeploymentId.slice(0, 8)})`);
			}

			await emitLog(targetDeploymentId, "system", "Rollback complete — deployment is running");
		} catch (error) {
			const message = summarizeDeploymentError(error);
			console.error(`[Orchestrator] Rollback of ${targetDeploymentId} failed:`, error);
			await emitLog(targetDeploymentId, "system", `Rollback failed: ${message}`);
			const r = await recordDeploymentFailure({
				deploymentId: targetDeploymentId,
				reason: message,
				source: "rollback",
			});
			if (!r.claimed) await updateDeploymentStatus(targetDeploymentId, "failed", { failureReason: message });
			throw error;
		}
	}
}

export const orchestrator = new PipelineOrchestrator();
