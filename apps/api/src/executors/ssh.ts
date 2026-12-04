import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseComposeServiceEnv } from "../orchestrator/compose-env";
import { verifyExternalNetworks } from "../orchestrator/compose-networks";
import { remoteScriptFailure, summarizeDeploymentError } from "../orchestrator/deployment-errors";
import type { Deployment, Project, Server } from "../types";
import { config } from "../utils/config";
import { CANCELLED_FAILURE_REASON } from "../utils/failure-outcome";
import { RemoteScriptAbortedError, removeRemoteCaddyRoute, runRemoteScript, syncRemoteCaddyRoute } from "../utils/ssh";
import { emitLog } from "./logging";
import { buildRemoteDeployScript, cleanupRemoteWorkspace, parseRemoteBuildResult } from "./ssh-build-script";
import {
	buildRemoteComposeDestroyScript,
	buildRemoteComposeScript,
	parseRemoteComposeResult,
	parseRemoteComposeVarsMarker,
} from "./ssh-compose-script";
import type { DeploymentExecutor, ExecutorCancelInput, ExecutorDeployInput, ExecutorRollbackInput } from "./types";

let repoModule: typeof import("../db/repo") | null = null;
let runtimeModule: typeof import("../orchestrator/runtime") | null = null;

const railpackGenerator = readFileSync(join(import.meta.dir, "../orchestrator/railpack-config-utils.ts"), "utf8");

const getRepo = async () => (repoModule ??= await import("../db/repo"));
const getRuntime = async () => (runtimeModule ??= await import("../orchestrator/runtime"));

const slugify = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 63);

const buildEnvVars = async (deployment: Deployment) => {
	const { listEnvironmentVariablesForDeploy } = await getRepo();
	const vars = await listEnvironmentVariablesForDeploy(
		deployment.projectId ?? "",
		deployment.environmentId ?? undefined,
	);
	const runtime = vars.filter((v) => v.scope !== "build");
	if (runtime.length === 0) return undefined;
	const envVars: Record<string, string> = {};
	for (const v of runtime) envVars[v.key] = v.value;
	return envVars;
};

const buildVolumes = async (deployment: Deployment, project: Project | null, server: Server) => {
	const { listVolumes } = await getRepo();
	const vols = await listVolumes(deployment.projectId ?? "");
	let volumes:
		| {
				hostPath?: string;
				volumeName?: string;
				mountPath: string;
				readOnly?: boolean;
		  }[]
		| undefined;
	if (vols.length > 0) {
		volumes = vols.map((v) => ({
			volumeName: v.dockerVolumeName ?? `vol-${v.id.slice(0, 12)}`,
			mountPath: v.mountPath,
		}));
	}
	const { resolveMountVolumes } = await import("../orchestrator/mounts");
	const mountVolumes = await resolveMountVolumes({
		projectId: project?.id ?? deployment.projectId ?? "",
		environmentId: deployment.environmentId ?? undefined,
		server,
	});
	if (mountVolumes.length > 0) {
		volumes = [...(volumes ?? []), ...mountVolumes];
	}
	return volumes;
};

const deployFromImage = async (
	deployment: Deployment,
	project: Project | null,
	server: Server,
	imageTag: string,
	oldDeployment?: Deployment,
) => {
	const { updateDeploymentStatus } = await getRepo();
	const { deployContainer } = await getRuntime();
	const envVars = await buildEnvVars(deployment);
	const volumes = await buildVolumes(deployment, project, server);
	const runtime = await deployContainer(
		deployment.id,
		imageTag,
		async (line) => {
			await emitLog(deployment.id, "deploy", line);
		},
		{
			projectId: deployment.projectId ?? undefined,
			projectName: project?.name,
			baseDomain: project?.baseDomain,
			oldContainerName: oldDeployment?.containerName ?? undefined,
			oldDeploymentId: oldDeployment?.id,
			envVars,
			volumes,
			cpuLimit: project?.cpuLimit,
			memoryLimitMb: project?.memoryLimitMb,
			appPort: project?.port,
			customRunOptions: project?.customRunOptions,
			healthCheck: project?.healthCheck,
			restartPolicy: project?.restartPolicy,
			restartMaxRetries: project?.restartMaxRetries,
			stopGracePeriodSeconds: project?.stopGracePeriodSeconds,
			targetServer: server,
		},
	);
	await updateDeploymentStatus(deployment.id, "running", {
		containerName: runtime.containerName,
		liveUrl: runtime.liveUrl,
		imageTag,
	});
	await emitLog(deployment.id, "system", "Deployment is running");
	return runtime;
};

const deployImageRemote = async (deployment: Deployment, project: Project, server: Server) => {
	const { listDeployments, updateDeploymentStatus } = await getRepo();
	const { ensureRegistryLogin, pullImage } = await import("../orchestrator/registry");
	const { findRegistryForImage } = await import("../db/repo/registries");

	await updateDeploymentStatus(deployment.id, "building", { failureReason: null });
	await emitLog(deployment.id, "system", `Deploying image ${deployment.sourceRef} on server ${server.name}`);

	const registryId = project.registryId ?? (await findRegistryForImage(deployment.sourceRef).catch(() => null));
	await ensureRegistryLogin(registryId, server, async (line) => emitLog(deployment.id, "build", line));
	await pullImage(deployment.sourceRef, project.imagePullPolicy ?? "always", server, async (line) =>
		emitLog(deployment.id, "build", line),
	);

	await updateDeploymentStatus(deployment.id, "deploying");
	const previous = (await listDeployments(project.id)).find(
		(d) => d.id !== deployment.id && d.status === "running" && d.containerName,
	);

	await deployFromImage(deployment, project, server, deployment.sourceRef, previous);

	if (previous) {
		await updateDeploymentStatus(previous.id, "inactive", { failureReason: "Superseded by new deployment" });
		await emitLog(previous.id, "system", `Deployment marked inactive (superseded by ${deployment.id.slice(0, 8)})`);
	}
};

const deployComposeRemote = async (deployment: Deployment, project: Project, server: Server) => {
	const { listEnvironmentVariablesForDeploy, listDeployments, updateDeploymentStatus } = await getRepo();
	await updateDeploymentStatus(deployment.id, "building", { failureReason: null });
	await emitLog(deployment.id, "system", `Deploying compose stack on server ${server.name} over SSH`);

	const rawMode = project.composeMode === "raw";
	const composeNetworks = project.composeNetworks ?? [];
	if (composeNetworks.length > 0) {
		await verifyExternalNetworks(composeNetworks, server);
	}

	const envVars = rawMode
		? []
		: await listEnvironmentVariablesForDeploy(project.id, deployment.environmentId ?? undefined);
	const serviceEnv = rawMode ? {} : parseComposeServiceEnv(project.composeServices);
	const { resolveProjectGitUrl } = await import("../orchestrator/source");
	const { seedComposeEnvVars } = await getRepo();

	const all = await listDeployments(project.id);
	const current = all.find((d) => d.status === "running" && d.id !== deployment.id);
	const previousStacks = rawMode
		? [...new Set([current?.containerName, current ? `deploy-${current.id}` : null].filter((n): n is string => !!n))]
		: [];

	const script = buildRemoteComposeScript({
		deploymentId: deployment.id,
		workspaceRoot: config.workspaceRoot,
		gitUrl: await resolveProjectGitUrl(project.id, deployment.sourceRef),
		branch: deployment.branch,
		commitSha: deployment.commitSha,
		projectName: project.name,
		dockerNetwork: config.dockerNetwork,
		environmentVariables: envVars,
		serviceEnv,
		composeMode: rawMode ? "raw" : "managed",
		composeNetworks,
		previousStacks,
		sourceDir: project.sourceDir,
	});

	const result = await runRemoteScript(server, script, {
		onLog: async (line) => {
			await emitLog(deployment.id, "build", line);
		},
	});
	const refs = parseRemoteComposeVarsMarker(result.stdout);
	if (refs.length > 0) {
		const seeded = await seedComposeEnvVars(project.id, deployment.environmentId ?? undefined, refs);
		if (seeded.size > 0) {
			await emitLog(
				deployment.id,
				"build",
				`Registered ${seeded.size} compose-defined env var(s) from the compose file: ${[...seeded.keys()].join(", ")}`,
			);
		}
	}
	if (result.code !== 0) throw new Error(remoteScriptFailure(result, "Remote compose build failed"));

	const composeResult = parseRemoteComposeResult(result.stdout);
	if (!composeResult) throw new Error("Remote compose completed without a result marker");

	await updateDeploymentStatus(deployment.id, "deploying");

	if (rawMode) {
		await emitLog(deployment.id, "system", "Raw compose stack started; no domains are managed for raw stacks");
		await updateDeploymentStatus(deployment.id, "running", {
			containerName: composeResult.projectName,
			liveUrl: null,
		});
		await emitLog(
			deployment.id,
			"system",
			`Raw deployment is running on server ${server.name} (stack: ${composeResult.projectName})`,
		);
		if (current) {
			await updateDeploymentStatus(current.id, "inactive", {
				failureReason: `Superseded by deployment ${deployment.id.slice(0, 8)}`,
			});
			await emitLog(current.id, "system", `Marked inactive (superseded by ${deployment.id.slice(0, 8)})`);
		}
		return;
	}

	await emitLog(deployment.id, "system", "Compose stack started — configuring routes");

	const slug = slugify(project.name);
	const primaryServiceName = project.composeService || Object.keys(composeResult.containers)[0];
	const _primaryContainer =
		composeResult.containers[primaryServiceName] || `deploy-${deployment.id}-${primaryServiceName}-1`;

	let customMappings: { serviceName: string; port: number | string; subdomain?: string }[] = [];
	if (project.composeServices) {
		if (typeof project.composeServices === "string") {
			try {
				customMappings = JSON.parse(project.composeServices);
			} catch {}
		} else if (Array.isArray(project.composeServices)) {
			customMappings = project.composeServices;
		}
	}

	const webServices: { name: string; container: string; port: number }[] = [];
	for (const [svcName, svcContainer] of Object.entries(composeResult.containers)) {
		const mapping = customMappings.find((c) => c.serviceName === svcName);
		if (mapping) {
			webServices.push({ name: svcName, container: svcContainer, port: Number(mapping.port) || 3000 });
		} else if (svcName === primaryServiceName) {
			webServices.push({
				name: svcName,
				container: svcContainer,
				port: project.composePort || composeResult.ports[svcName] || 3000,
			});
		} else {
			webServices.push({ name: svcName, container: svcContainer, port: composeResult.ports[svcName] || 3000 });
		}
	}

	const { buildCaddySnippet } = await import("../utils/domain-verifier");
	const { shouldRouteViaIngress } = await import("../utils/ingress");
	const { baseDomainFor } = await import("../utils/routes");
	const { getIngressServer } = await import("../utils/ingress");
	const { upsertRoute } = await import("../db/repo");

	const ingressServer = await getIngressServer();
	const viaIngress = shouldRouteViaIngress(server, ingressServer);
	const primary = webServices.find((s) => s.name === primaryServiceName) || webServices[0];

	let snippet = await buildCaddySnippet(slug, primary.container, project.id, undefined, primary.port);

	const rawBaseDomain = config.caddyBaseDomain || "localhost";
	const baseDomainForCaddy = rawBaseDomain === "localhost" ? `${rawBaseDomain}:80` : rawBaseDomain;

	if (!snippet.trim() || snippet.trim().startsWith(":")) {
		const fallbackDomain = `${slug}.${rawBaseDomain === "localhost" ? "localhost" : rawBaseDomain}`;
		const domain = rawBaseDomain === "localhost" ? `${fallbackDomain}:80` : fallbackDomain;
		snippet = `${domain} {\n  log {\n    output stdout\n    format json\n  }\n  reverse_proxy ${primary.container}:${primary.port}\n}\n`;
	}
	const { isDbServiceName } = await import("../utils/compose-ingress");
	for (const svc of webServices) {
		if (svc.name === primaryServiceName) continue;
		if (isDbServiceName(svc.name)) continue;
		const customMatch = customMappings.find((c) => c.serviceName === svc.name);
		const domains: string[] = [];
		if (customMatch?.subdomain?.trim()) {
			domains.push(`${customMatch.subdomain.trim()}.${slug}.${baseDomainForCaddy}`);
		} else {
			domains.push(`${svc.name}.${slug}.${baseDomainForCaddy}`);
			if (svc.name === "server" && !domains.includes(`api.${slug}.${baseDomainForCaddy}`)) {
				domains.push(`api.${slug}.${baseDomainForCaddy}`);
			}
		}
		snippet += `\n${domains.join(", ")} {\n  log {\n    output stdout\n    format json\n  }\n  reverse_proxy ${svc.container}:${svc.port}\n}\n`;
	}

	const hostname = `${slug}.${baseDomainFor()}`;
	const primaryPort = primary.port;
	const allContainerNames = webServices.map((s) => s.container);

	let effectiveSnippet: string;
	if (viaIngress) {
		const blockRegex = /^([^\n]+?)\s*\{\n([\s\S]*?)\n\}\s*$/gm;
		effectiveSnippet = snippet.replace(blockRegex, (_match, domainLine: string, body: string) => {
			const domains = domainLine.split(",").map((d: string) => d.trim());
			const portedDomains = domains.map((d: string) => {
				const stripped = d.replace(/:\d+$/, "");
				return `${stripped}:80`;
			});
			return `${portedDomains.join(", ")} {\n${body}\n}`;
		});
	} else {
		effectiveSnippet = snippet;
	}

	if (server.mode === "ssh" || server.mode === "docker_tcp") {
		await syncRemoteCaddyRoute(server, `${slug}.caddy`, effectiveSnippet);
		await upsertRoute({
			serverId: server.id,
			deploymentId: deployment.id,
			projectId: project.id,
			hostname,
			routeFile: `${slug}.caddy`,
			port: primaryPort,
			targetContainers: allContainerNames,
			status: "active",
		});
	}

	if (viaIngress && ingressServer) {
		const { computeComposeIngressHostnames, syncComposeIngressRoutes } = await import("../utils/compose-ingress");
		const allHostnames = computeComposeIngressHostnames(
			webServices.map((s) => ({ name: s.name, port: s.port })),
			primaryServiceName,
			slug,
			baseDomainFor(),
			customMappings,
		);
		await emitLog(
			deployment.id,
			"system",
			`Registering ${allHostnames.length} ingress route(s) on ${ingressServer.name}: ${allHostnames.map((h) => h.hostname).join(", ")}`,
		);
		await syncComposeIngressRoutes(ingressServer, server, deployment, project, allHostnames);
	}

	const scheme = rawBaseDomain === "localhost" ? "http" : "https";
	const liveUrl = `${scheme}://${hostname}`;

	await updateDeploymentStatus(deployment.id, "running", {
		containerName: composeResult.projectName,
		liveUrl,
	});
	await emitLog(deployment.id, "system", `Deployment is running at ${liveUrl}`);

	if (current) {
		await updateDeploymentStatus(current.id, "inactive", {
			failureReason: `Superseded by deployment ${deployment.id.slice(0, 8)}`,
		});
		await emitLog(current.id, "system", `Marked inactive (superseded by ${deployment.id.slice(0, 8)})`);
	}
};

const markFailed = async (deploymentId: string, error: unknown) => {
	const { recordDeploymentFailure } = await getRepo();
	const message = summarizeDeploymentError(error);
	await emitLog(deploymentId, "system", `Deployment failed: ${message}`);
	await recordDeploymentFailure({ deploymentId, reason: message, source: "ssh" });
};

const remoteBuilds = new Map<string, { controller: AbortController; pgid?: string }>();

export const parseRemoteBuildPgid = (line: string): string | undefined => {
	const match = line.match(/DEQUL_PGID:\s*(\d+)/);
	if (!match) return undefined;
	const pgid = Number(match[1]);
	if (!Number.isSafeInteger(pgid) || pgid <= 1) return undefined;
	return match[1];
};

export const killRemoteBuildGroup = async (
	server: Parameters<typeof runRemoteScript>[0],
	pgid: string,
	run: typeof runRemoteScript = runRemoteScript,
): Promise<boolean> => {
	try {
		const result = await run(
			server,
			`kill -TERM -- -${pgid} 2>/dev/null || true
sleep 3
kill -KILL -- -${pgid} 2>/dev/null || true`,
		);
		return result.code === 0;
	} catch {
		return false;
	}
};

export const sshExecutor: DeploymentExecutor = {
	mode: "ssh",

	async deploy({ deployment, project, server }: ExecutorDeployInput) {
		if (!project) throw new Error("Deployment requires a project");
		if (deployment.sourceType === "image") {
			await deployImageRemote(deployment, project, server);
			return;
		}
		if (deployment.sourceType !== "git") throw new Error("SSH mode currently supports Git and image deployments");

		if (project.buildType === "compose") {
			try {
				await deployComposeRemote(deployment, project, server);
			} catch (error) {
				await markFailed(deployment.id, error);
			}
			return;
		}

		const { listEnvironmentVariablesForDeploy, listDeployments, updateDeploymentStatus } = await getRepo();
		await updateDeploymentStatus(deployment.id, "building", { failureReason: null });
		await emitLog(
			deployment.id,
			"system",
			`Deploying on server ${server.name} over SSH (build runs on the target machine)`,
		);

		const imageTag = `${slugify(project.name)}-${deployment.id.slice(0, 8)}:latest`;
		const allRows = await listEnvironmentVariablesForDeploy(project.id, deployment.environmentId ?? undefined);
		const envVars = allRows.filter((v) => v.scope !== "runtime");
		const { resolveProjectGitUrl } = await import("../orchestrator/source");
		const pgidEcho = `echo "DEQUL_PGID:$(ps -o pgid= -p $$ | tr -d ' ')"`;
		const script = `${pgidEcho}\n${buildRemoteDeployScript({
			deploymentId: deployment.id,
			workspaceRoot: config.workspaceRoot,
			gitUrl: await resolveProjectGitUrl(project.id, deployment.sourceRef),
			branch: deployment.branch,
			commitSha: deployment.commitSha,
			imageTag,
			clearCache: deployment.clearCache || project.buildCachePolicy === "no-cache",
			environmentVariables: envVars,
			sourceDir: project.sourceDir,
			projectType: project.projectType,
			buildCommand: project.buildCommand,
			installCommand: project.installCommand,
			outputDir: project.outputDir,
			startCommand: project.startCommand,
			railpackGenerator,
		})}`;

		const buildEntry = { controller: new AbortController() };
		remoteBuilds.set(deployment.id, buildEntry);
		try {
			const result = await runRemoteScript(server, script, {
				signal: buildEntry.controller.signal,
				onLog: async (line) => {
					const pgid = parseRemoteBuildPgid(line);
					if (pgid) {
						if (buildEntry.pgid === undefined) buildEntry.pgid = pgid;
						return;
					}
					await emitLog(deployment.id, "build", line);
				},
			});
			if (result.code !== 0) throw new Error(remoteScriptFailure(result, "Remote build failed"));

			const buildResult = parseRemoteBuildResult(result.stdout);
			if (!buildResult) throw new Error("Remote build completed without a result marker");

			await updateDeploymentStatus(deployment.id, "deploying");
			await emitLog(deployment.id, "system", "Build complete — starting container on server");

			const all = await listDeployments(project.id);
			const current = all.find((d) => d.status === "running" && d.id !== deployment.id);

			await deployFromImage(deployment, project, server, buildResult.imageTag, current);

			if (current) {
				await updateDeploymentStatus(current.id, "inactive", {
					failureReason: `Superseded by deployment ${deployment.id.slice(0, 8)}`,
				});
				await emitLog(current.id, "system", `Marked inactive (superseded by ${deployment.id.slice(0, 8)})`);
			}
		} catch (error) {
			if (!(error instanceof RemoteScriptAbortedError)) {
				await markFailed(deployment.id, error);
			}
		} finally {
			remoteBuilds.delete(deployment.id);
			await cleanupRemoteWorkspace(server, deployment.id);
		}
	},

	async rollback({ deployment, project, server, imageTag }: ExecutorRollbackInput) {
		if (project?.buildType === "compose") {
			throw new Error(
				"Rollback is not supported for Docker Compose deployments. Redeploy with the desired commit instead.",
			);
		}
		const { getProjectById, listDeployments, updateDeploymentStatus } = await getRepo();
		await updateDeploymentStatus(deployment.id, "deploying");
		await emitLog(deployment.id, "system", `Rolling back to this version (image: ${imageTag})`);
		try {
			const all = await listDeployments(deployment.projectId ?? "");
			const current = all.find((d) => d.status === "running" && d.id !== deployment.id);
			const resolvedProject = project ?? (deployment.projectId ? await getProjectById(deployment.projectId) : null);
			const runtime = await deployFromImage(deployment, resolvedProject, server, imageTag, current);
			if (current) {
				await updateDeploymentStatus(current.id, "inactive", {
					failureReason: `Superseded by rollback to ${deployment.id.slice(0, 8)}`,
				});
				await emitLog(current.id, "system", `Marked inactive (rolled back to ${deployment.id.slice(0, 8)})`);
			}
			return runtime;
		} catch (error) {
			const message = summarizeDeploymentError(error);
			await emitLog(deployment.id, "system", `Rollback failed: ${message}`);
			const { recordDeploymentFailure, updateDeploymentStatus } = await getRepo();
			const r = await recordDeploymentFailure({ deploymentId: deployment.id, reason: message, source: "rollback" });
			if (!r.claimed) await updateDeploymentStatus(deployment.id, "failed", { failureReason: message });
			throw error;
		}
	},

	async destroy({ deployment, project, server }) {
		const { deleteDeploymentAndLogs, deleteRoutesByDeployment } = await getRepo();
		const { tryRun } = await getRuntime();

		if (project?.buildType === "compose" && deployment.containerName) {
			const script = buildRemoteComposeDestroyScript(deployment.containerName);
			await runRemoteScript(server, script, {
				onLog: async (line) => {
					await emitLog(deployment.id, "system", line);
				},
			});
		} else if (deployment.containerName) {
			await tryRun("docker", ["stop", "-t", "5", deployment.containerName], server);
			await tryRun("docker", ["rm", "-f", deployment.containerName], server);
		}
		if (deployment.imageTag && deployment.sourceType !== "image") {
			await tryRun("docker", ["rmi", "-f", deployment.imageTag], server);
		}
		const slug = slugify(project?.name || deployment.projectId || deployment.id);
		await removeRemoteCaddyRoute(server, `${slug}.caddy`);
		const { getIngressServer, removeIngressRouteFile } = await import("../utils/ingress");
		const ingressServer = await getIngressServer();
		if (ingressServer && ingressServer.id !== server.id) {
			const { listRoutesByDeployment } = await getRepo();
			const deploymentRoutes = await listRoutesByDeployment(deployment.id);
			for (const route of deploymentRoutes) {
				if (route.routeFile !== `${slug}.caddy`) {
					await removeRemoteCaddyRoute(server, route.routeFile);
				}
				if (route.upstreamHost) {
					await removeIngressRouteFile(ingressServer, {
						hostname: route.hostname,
						routeFile: route.routeFile,
					});
				}
			}
		}
		await deleteRoutesByDeployment(deployment.id);
		await deleteDeploymentAndLogs(deployment.id);
	},

	async cancel({ deployment, server }: ExecutorCancelInput) {
		const { recordDeploymentCancellation } = await getRepo();
		if (deployment.status !== "pending" && deployment.status !== "building") return;
		await recordDeploymentCancellation({
			deploymentId: deployment.id,
			reason: CANCELLED_FAILURE_REASON,
			source: "ssh",
		});
		const entry = remoteBuilds.get(deployment.id);
		let remoteStopped = false;
		if (entry) {
			entry.controller.abort();
			if (entry.pgid) {
				let timer: ReturnType<typeof setTimeout> | undefined;
				const timeout = new Promise<false>((resolve) => {
					timer = setTimeout(() => resolve(false), 10_000);
				});
				remoteStopped = await Promise.race([killRemoteBuildGroup(server, entry.pgid), timeout]);
				clearTimeout(timer);
			}
		}
		await emitLog(
			deployment.id,
			"system",
			remoteStopped
				? "Deployment cancelled by user — remote build processes stopped"
				: entry?.pgid
					? "Deployment cancelled by user — remote build termination could not be confirmed"
					: "Deployment cancelled by user (remote build may continue on the server)",
		);
	},
};
