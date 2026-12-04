import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { HealthCheckConfig, Server } from "../types";
import { config } from "../utils/config";
import { DEQUL_MANAGED_LABEL } from "../utils/dequl-labels";
import { dockerBin } from "../utils/docker-bin";
import { dockerRun, dockerRunTry } from "../utils/docker-run";
import { syncRemoteCaddyRoute } from "../utils/ssh";
import { buildHealthCheckArgs, buildRestartArgs, waitForHealthyContainer } from "./health";

const slugify = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 63);

export interface RuntimeOpts {
	projectId?: string;
	projectName?: string;
	baseDomain?: string | null;
	oldContainerName?: string;
	oldDeploymentId?: string;
	envVars?: Record<string, string>;
	volumes?: { hostPath?: string; volumeName?: string; mountPath: string; readOnly?: boolean }[];
	replicas?: number;
	cpuLimit?: number | null;
	memoryLimitMb?: number | null;
	appPort?: number;
	healthCheck?: HealthCheckConfig | null;
	restartPolicy?: string | null;
	restartMaxRetries?: number | null;
	stopGracePeriodSeconds?: number | null;
	maintenanceEnabled?: boolean;
	maintenanceMessage?: string | null;
	customRunOptions?: string[];
	targetServer?: Server | null;
}

export interface ContainerRunArgsOpts {
	containerName: string;
	imageTag: string;
	appPort: number;
	envVars?: Record<string, string>;
	volumes?: { hostPath?: string; volumeName?: string; mountPath: string; readOnly?: boolean }[];
	cpuLimit?: number | null;
	memoryLimitMb?: number | null;
	healthCheck?: HealthCheckConfig | null;
	restartPolicy?: string | null;
	restartMaxRetries?: number | null;
	stopGracePeriodSeconds?: number | null;
	customRunOptions?: string[];
}

export const buildContainerRunArgs = (opts: ContainerRunArgsOpts): string[] => {
	const args = [
		"run",
		"-d",
		"--name",
		opts.containerName,
		"--network",
		config.dockerNetwork,
		"-l",
		DEQUL_MANAGED_LABEL,
		"-e",
		`PORT=${opts.appPort}`,
		...buildRestartArgs(opts.restartPolicy, opts.restartMaxRetries, opts.stopGracePeriodSeconds),
		...buildHealthCheckArgs(opts.healthCheck, opts.appPort),
	];
	if (opts.cpuLimit && opts.cpuLimit > 0) {
		args.push("--cpus", String(opts.cpuLimit));
	}
	if (opts.memoryLimitMb && opts.memoryLimitMb > 0) {
		args.push("--memory", `${Math.round(opts.memoryLimitMb)}m`);
	}
	for (const [key, value] of Object.entries(opts.envVars ?? {})) {
		args.push("-e", `${key}=${value}`);
	}
	for (const vol of opts.volumes ?? []) {
		if (vol.volumeName) {
			args.push("-v", `${vol.volumeName}:${vol.mountPath}`);
		} else if (vol.hostPath) {
			args.push("-v", `${vol.hostPath}:${vol.mountPath}${vol.readOnly ? ":ro" : ""}`);
		}
	}
	args.push(...(opts.customRunOptions ?? []));
	args.push(opts.imageTag);
	return args;
};

export const run = dockerRun;

export const tryRun = dockerRunTry;

const getCaddyContainer = async (): Promise<string> => {
	const output = await run(dockerBin, [
		"ps",
		"--filter",
		"name=caddy",
		"--filter",
		"label=com.docker.compose.service=caddy",
		"--format",
		"{{.Names}}",
	]);
	const name = output.split("\n")[0]?.trim();
	if (!name) throw new Error("Caddy container not found");
	return name;
};

export interface ContainerInstanceState {
	exists: boolean;
	status: string | null;
	logs?: string | null;
}

export type Phase = "initial" | "stability" | "restart";

export type InstanceVerdict =
	| { action: "return" }
	| { action: "retry"; note?: string }
	| { action: "fatal"; error: Error };

export const evaluateInstanceState = (state: ContainerInstanceState, phase: Phase = "initial"): InstanceVerdict => {
	if (!state.exists) return { action: "retry", note: "not created yet" };
	const logs = (state.logs ?? "").trim() || "*No logs produced*";
	if (state.status === "running") return { action: "return" };
	if (state.status === "exited") {
		const reason = phase === "stability" ? "crashed shortly after starting" : "exited immediately";
		return { action: "fatal", error: new Error(`Container ${reason}. Logs:\n${logs}`) };
	}
	return { action: "retry", note: state.status === "created" ? "still initializing" : undefined };
};

const waitForRunningContainer = async (
	containerName: string,
	retries: number,
	onLog: (line: string) => Promise<void>,
	server?: Server | null,
) => {
	for (let attempt = 0; attempt < retries; attempt++) {
		try {
			const exists = await run(dockerBin, ["inspect", "-f", "{{.Id}}", containerName], server)
				.then(() => true)
				.catch(() => false);
			const status = exists
				? (await run(dockerBin, ["inspect", "-f", "{{.State.Status}}", containerName], server)).trim()
				: null;
			const logs =
				exists && status === "exited"
					? await run(dockerBin, ["logs", "--tail", "50", containerName], server).catch(() => null)
					: null;
			const verdict = evaluateInstanceState({ exists, status, logs });
			if (verdict.action === "return") {
				await new Promise((r) => setTimeout(r, 2000));
				const stabilityStatus = (
					await run(dockerBin, ["inspect", "-f", "{{.State.Status}}", containerName], server)
				).trim();
				const stabilityLogs =
					stabilityStatus !== "running"
						? await run(dockerBin, ["logs", "--tail", "50", containerName], server).catch(() => null)
						: null;
				const stabilityVerdict = evaluateInstanceState(
					{ exists: true, status: stabilityStatus, logs: stabilityLogs },
					"stability",
				);
				if (stabilityVerdict.action === "fatal") throw stabilityVerdict.error;
				if (stabilityStatus !== "running") {
					const logs = (stabilityLogs ?? "").trim() || "*No logs produced*";
					throw new Error(`Container crashed shortly after starting. Logs:\n${logs}`);
				}
				return;
			}
			if (verdict.action === "fatal") throw verdict.error;
			if (verdict.note) await onLog(`Container ${containerName} ${verdict.note}...`);
		} catch (e: any) {
			if (e.message?.includes("exited immediately") || e.message?.includes("crashed shortly")) throw e;
		}
		await new Promise((r) => setTimeout(r, 500));
	}
	await onLog(`Container ${containerName} did not reach running state — attempting docker start`);
	await tryRun(dockerBin, ["network", "disconnect", "-f", config.dockerNetwork, containerName], server);
	await tryRun(dockerBin, ["start", containerName], server);
	await tryRun(dockerBin, ["network", "connect", config.dockerNetwork, containerName], server);
	await verifyRunningAfterStart(containerName, onLog, server);
};

const verifyRunningAfterStart = async (
	containerName: string,
	onLog: (line: string) => Promise<void>,
	server?: Server | null,
): Promise<string> => {
	let lastStatus: string | null = null;
	let lastLogs: string | null = null;
	for (let attempt = 0; attempt < 10; attempt++) {
		await new Promise((r) => setTimeout(r, 1000));
		try {
			const exists = await run(dockerBin, ["inspect", "-f", "{{.Id}}", containerName], server)
				.then(() => true)
				.catch(() => false);
			lastStatus = exists
				? (await run(dockerBin, ["inspect", "-f", "{{.State.Status}}", containerName], server)).trim()
				: null;
			if (exists && lastStatus !== "running") {
				lastLogs = await run(dockerBin, ["logs", "--tail", "50", containerName], server).catch(() => lastLogs);
			}
			const verdict = evaluateInstanceState({ exists, status: lastStatus, logs: lastLogs }, "restart");
			if (verdict.action === "fatal") throw verdict.error;
		} catch (e: any) {
			if (e.message?.includes("exited immediately") || e.message?.includes("crashed shortly")) throw e;
		}
	}
	if (lastStatus === "running") {
		await onLog(`Container ${containerName} is running after restart`);
		return "running";
	}
	const logs = (lastLogs ?? "").trim() || "*No logs produced*";
	throw new Error(
		`Container ${containerName} did not reach running state even after docker start (status: ${lastStatus ?? "unknown"}). Logs:\n${logs}`,
	);
};

export const ensureContainerRunning = async (containerName: string) => {
	try {
		const exists = await run(dockerBin, ["inspect", "-f", "{{.Id}}", containerName])
			.then(() => true)
			.catch(() => false);
		if (!exists) {
			console.warn(`Container ${containerName} not found — skipping reconciliation`);
			return;
		}
		const status = (await run(dockerBin, ["inspect", "-f", "{{.State.Status}}", containerName])).trim();
		if (status !== "running") {
			await tryRun(dockerBin, ["network", "disconnect", "-f", config.dockerNetwork, containerName]);
			await run(dockerBin, ["start", containerName]);
		}
		await tryRun(dockerBin, ["network", "connect", config.dockerNetwork, containerName]);
	} catch (error) {
		console.error(`Failed to reconcile container ${containerName}:`, error);
	}
};

export const reloadCaddy = async () => {
	if (process.env.NODE_ENV === "test") return;
	const caddyContainer = await getCaddyContainer();
	await run(dockerBin, ["exec", caddyContainer, "caddy", "reload", "--config", "/etc/caddy/Caddyfile"]);
};

export const getContainerName = (deploymentId: string, projectName?: string, projectId?: string) => {
	const slug = slugify(projectName || projectId || deploymentId);
	return `${slug}-${deploymentId.slice(0, 8)}`;
};

export const cleanupFailedDeployment = async (
	deploymentId: string,
	imageTag?: string | null,
	projectName?: string,
	projectId?: string,
	sourceType?: string | null,
) => {
	const containerName = getContainerName(deploymentId, projectName, projectId);
	await tryRun(dockerBin, ["network", "disconnect", "-f", config.dockerNetwork, containerName]);
	await tryRun(dockerBin, ["rm", "-f", containerName]);
	if (imageTag && sourceType !== "image") {
		await tryRun(dockerBin, ["rmi", "-f", imageTag]);
	}
};

export const runPreDeployCommand = async (
	imageTag: string,
	command: string,
	opts: {
		envVars?: Record<string, string>;
		server?: Server | null;
		network?: string;
		onLog: (line: string) => Promise<void>;
	},
) => {
	await opts.onLog(`Running pre-deploy command: ${command}`);
	const args = ["run", "--rm", "--network", opts.network ?? config.dockerNetwork];
	for (const [key, value] of Object.entries(opts.envVars ?? {})) {
		args.push("-e", `${key}=${value}`);
	}
	args.push(imageTag, "sh", "-c", command);
	await run(dockerBin, args, opts.server);
	await opts.onLog("Pre-deploy command completed");
};

export const runPostDeployCommand = async (
	containerName: string,
	command: string,
	opts: { server?: Server | null; onLog: (line: string) => Promise<void> },
) => {
	await opts.onLog(`Running post-deploy command: ${command}`);
	await run(dockerBin, ["exec", containerName, "sh", "-c", command], opts.server);
	await opts.onLog("Post-deploy command completed");
};

export const deployContainer = async (
	deploymentId: string,
	imageTag: string,
	onLog: (line: string) => Promise<void>,
	opts: RuntimeOpts = {},
) => {
	const slug = slugify(opts.projectName || opts.projectId || deploymentId);
	const shortId = deploymentId.slice(0, 8);
	const containerName = `${slug}-${shortId}`;
	const effectiveBaseDomain = opts.baseDomain || config.caddyBaseDomain;
	const scheme = effectiveBaseDomain === "localhost" ? "http" : "https";
	const liveUrl = `${scheme}://${slug}.${effectiveBaseDomain}`;

	await onLog(`Starting container ${containerName} from image ${imageTag}`);

	const appPort = opts.appPort ?? config.appInternalPort;

	const volumes = opts.volumes?.length
		? opts.volumes
		: opts.projectId
			? [{ volumeName: `vol-${opts.projectId.slice(0, 12)}`, mountPath: "/app/data" }]
			: undefined;
	for (const vol of volumes ?? []) {
		if (vol.volumeName) {
			await tryRun(dockerBin, ["volume", "create", vol.volumeName], opts.targetServer);
		}
	}

	await tryRun(dockerBin, ["network", "create", config.dockerNetwork], opts.targetServer);
	const dockerArgs = buildContainerRunArgs({
		containerName,
		imageTag,
		appPort,
		envVars: opts.envVars,
		volumes,
		cpuLimit: opts.cpuLimit,
		memoryLimitMb: opts.memoryLimitMb,
		healthCheck: opts.healthCheck,
		restartPolicy: opts.restartPolicy,
		restartMaxRetries: opts.restartMaxRetries,
		stopGracePeriodSeconds: opts.stopGracePeriodSeconds,
		customRunOptions: opts.customRunOptions,
	});

	await run(dockerBin, dockerArgs, opts.targetServer);
	await onLog(`Waiting for container ${containerName} to report running`);
	await waitForRunningContainer(containerName, 40, onLog, opts.targetServer);
	await tryRun(dockerBin, ["network", "connect", config.dockerNetwork, containerName], opts.targetServer);
	if (opts.healthCheck && opts.healthCheck.type !== "none") {
		await waitForHealthyContainer(containerName, opts.healthCheck, onLog, opts.targetServer);
	}

	const { buildCaddySnippet } = await import("../utils/domain-verifier");
	const caddySnippet = await buildCaddySnippet(slug, containerName, opts.projectId, undefined, opts.appPort);
	const { upsertRoute } = await import("../db/repo");
	const { baseDomainFor } = await import("../utils/routes");
	const { getIngressServer, shouldRouteViaIngress, projectServerSite, syncIngressRoute, upsertIngressRoute } =
		await import("../utils/ingress");
	const ingressServer = await getIngressServer();
	const viaIngress = shouldRouteViaIngress(opts.targetServer ?? null, ingressServer);
	const effectiveSnippet = viaIngress
		? projectServerSite(`${slug}.${baseDomainFor()}`, opts.appPort ?? config.appInternalPort, [containerName], true)
		: caddySnippet;
	const routeInfo = {
		hostname: `${slug}.${baseDomainFor()}`,
		routeFile: `${slug}.caddy`,
		port: opts.appPort ?? config.appInternalPort,
		containers: [containerName],
	};

	if (opts.targetServer?.mode === "ssh" || opts.targetServer?.mode === "docker_tcp") {
		await onLog(`Syncing Caddy route to remote server (${opts.targetServer.name}): ${slug}.caddy`);
		await syncRemoteCaddyRoute(opts.targetServer, `${slug}.caddy`, effectiveSnippet);
		await upsertRoute({
			serverId: opts.targetServer.id,
			deploymentId: deploymentId,
			projectId: opts.projectId ?? null,
			hostname: `${slug}.${baseDomainFor()}`,
			routeFile: `${slug}.caddy`,
			port: opts.appPort ?? config.appInternalPort,
			targetContainers: [containerName],
			status: "active",
		});
	} else {
		const caddyRouteFile = join(config.caddyRoutesDir, `${slug}.caddy`);
		await onLog(`Writing Caddy route file: ${caddyRouteFile}`);
		await writeFile(caddyRouteFile, effectiveSnippet, "utf8");

		await onLog("Reloading Caddy to apply dynamic route");
		try {
			await reloadCaddy();
		} catch (error) {
			await onLog(
				`Caddy reload failed (might not be ready): ${error instanceof Error ? error.message : String(error)}`,
			);
		}
		await upsertRoute({
			serverId: "local",
			deploymentId: deploymentId,
			projectId: opts.projectId ?? null,
			hostname: `${slug}.${baseDomainFor()}`,
			routeFile: `${slug}.caddy`,
			port: opts.appPort ?? config.appInternalPort,
			targetContainers: [containerName],
			status: "active",
		});
	}

	if (viaIngress && ingressServer && opts.targetServer) {
		await onLog(`Registering ingress route on ${ingressServer.name} for ${routeInfo.hostname}`);
		await syncIngressRoute(ingressServer, opts.targetServer.host, routeInfo);
		await upsertIngressRoute(ingressServer.id, opts.projectId ?? null, deploymentId, opts.targetServer.host, routeInfo);
	}
	await onLog("Caddy route reload completed");

	if (opts.oldContainerName && opts.oldContainerName !== containerName) {
		await onLog(`Gracefully stopping old container: ${opts.oldContainerName}`);
		await tryRun(dockerBin, ["stop", "-t", "10", opts.oldContainerName], opts.targetServer);
		const removed = await tryRun(dockerBin, ["rm", "-f", opts.oldContainerName], opts.targetServer);
		if (removed !== undefined) {
			await onLog(`Old container ${opts.oldContainerName} removed`);
		} else {
			await onLog(`Could not confirm removal of old container ${opts.oldContainerName}`);
		}
	}

	if (opts.oldDeploymentId && opts.oldDeploymentId !== deploymentId) {
		const listed = await tryRun(
			dockerBin,
			["ps", "-a", "--format", "{{.Names}}", "--filter", `name=deploy-${opts.oldDeploymentId}-replica-`],
			opts.targetServer,
		);
		const replicaNames = (listed ?? "")
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean);
		const removedNames: string[] = [];
		const stuckNames: string[] = [];
		for (const replicaName of replicaNames) {
			await tryRun(dockerBin, ["stop", "-t", "10", replicaName], opts.targetServer);
			const removed = await tryRun(dockerBin, ["rm", "-f", replicaName], opts.targetServer);
			if (removed !== undefined) removedNames.push(replicaName);
			else stuckNames.push(replicaName);
		}
		if (removedNames.length > 0) {
			await onLog(
				`Removed ${removedNames.length} replica(s) of previous deployment ${opts.oldDeploymentId.slice(0, 8)}`,
			);
		}
		if (stuckNames.length > 0) {
			await onLog(`Could not confirm removal of replica(s): ${stuckNames.join(", ")}`);
		}
	}

	await onLog(`Deployment reachable at ${liveUrl}`);
	return { containerName, routePath: `/apps/${slug}`, liveUrl };
};
