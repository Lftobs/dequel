import { createHmac } from "node:crypto";
import type { Deployment } from "../types";
import {
	getLatestRunningDeployment,
	getLogDrainSecret,
	getProjectById,
	getServerById,
	listEnabledLogDrains,
	recordLogDrainDelivery,
	updateLogDrainCursor,
} from "../db/repo";
import type { LogDrain } from "../types";
import { readRuntimeLogsSince } from "../orchestrator/runtime-logs";
import { config } from "../utils/config";

const TICK_INTERVAL_MS = 5_000;
const MAX_DELIVERY_ATTEMPTS = 3;
const POST_TIMEOUT_MS = 10_000;

export interface DeliveryOutcome {
	status: "delivered" | "failed";
	attempts: number;
	responseStatus: number | null;
	error: string | null;
}

export interface LogDrainTestResult {
	status: "delivered" | "failed";
	responseStatus: number | null;
	error: string | null;
	attempts: number;
	deliveryId: string;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const retryDelayMs = (attempt: number) => config.queueRetryBaseMs * 2 ** (attempt - 1);

const postWithRetries = async (
	url: string,
	body: string,
	secret: string | null,
	extraHeaders: Record<string, string>,
): Promise<DeliveryOutcome> => {
	const headers: Record<string, string> = { "Content-Type": "application/json", ...(extraHeaders ?? {}) };
	if (secret) headers["x-dequel-signature"] = createHmac("sha256", secret).update(body).digest("hex");
	let attempts = 0;
	let lastError: string | null = null;
	let responseStatus: number | null = null;
	while (attempts < MAX_DELIVERY_ATTEMPTS) {
		attempts += 1;
		try {
			const res = await fetch(url, {
				method: "POST",
				headers,
				body,
				redirect: "manual",
				signal: AbortSignal.timeout(POST_TIMEOUT_MS),
			});
			if (res.ok) return { status: "delivered", attempts, responseStatus: res.status, error: null };
			responseStatus = res.status;
			lastError = `Endpoint returned ${res.status}`;
		} catch (err) {
			lastError = err instanceof Error ? err.message : String(err);
		}
		if (attempts < MAX_DELIVERY_ATTEMPTS) await sleep(retryDelayMs(attempts));
	}
	return { status: "failed", attempts, responseStatus, error: lastError };
};

interface DrainTarget {
	deployment: Deployment;
	containerName: string;
	server: Awaited<ReturnType<typeof getServerById>>;
}

const resolveDrainTarget = async (drain: LogDrain): Promise<DrainTarget | null> => {
	const deployment = await getLatestRunningDeployment(drain.projectId, drain.environmentId);
	if (!deployment) return null;
	const server = deployment.serverId
		? await getServerById(deployment.serverId).catch(() => null)
		: await getServerById("local");
	return { deployment, containerName: deployment.containerName ?? `deploy-${deployment.id}`, server };
};

const buildBatchBody = async (drain: LogDrain, lines: string[], containerName: string | null): Promise<string> => {
	const project = await getProjectById(drain.projectId);
	return JSON.stringify({
		drain: drain.name,
		drainId: drain.id,
		project: { id: drain.projectId, name: project?.name ?? null },
		environment: drain.environmentId ? { id: drain.environmentId, name: drain.environmentName } : null,
		container: containerName,
		lines,
		sentAt: new Date().toISOString(),
	});
};

const postDrainBatch = async (
	drain: LogDrain,
	lines: string[],
	containerName: string | null,
): Promise<DeliveryOutcome> => {
	const body = await buildBatchBody(drain, lines, containerName);
	const secret = await getLogDrainSecret(drain.id);
	return postWithRetries(drain.url, body, secret, drain.extraHeaders);
};

export const runDrainBatch = async (drain: LogDrain): Promise<void> => {
	const target = await resolveDrainTarget(drain);
	if (!target) return;
	const { deployment, containerName, server } = target;
	if (!server) {
		await recordLogDrainDelivery(drain.id, {
			status: "failed",
			lines: 0,
			attempts: 0,
			lastError: "No server available for the running deployment",
			responseStatus: null,
		});
		return;
	}
	if (server.mode === "agent") {
		await recordLogDrainDelivery(drain.id, {
			status: "failed",
			lines: 0,
			attempts: 0,
			lastError: `Server "${server.name}" uses agent mode, which does not support log drains`,
			responseStatus: null,
		});
		return;
	}
	if (server.status === "disconnected" || server.status === "failed") {
		await recordLogDrainDelivery(drain.id, {
			status: "failed",
			lines: 0,
			attempts: 0,
			lastError: `Server "${server.name}" is offline`,
			responseStatus: null,
		});
		return;
	}

	const windowStart = drain.lastCursor ?? new Date().toISOString();
	let lines: string[];
	try {
		const output = await readRuntimeLogsSince(deployment, windowStart);
		lines = output.map((line) => line.message);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		await recordLogDrainDelivery(drain.id, {
			status: "failed",
			lines: 0,
			attempts: 0,
			lastError: `Server "${server.name}": ${message}`,
			responseStatus: null,
		});
		return;
	}
	const windowEnd = new Date().toISOString();
	if (lines.length === 0) {
		await updateLogDrainCursor(drain.id, windowEnd);
		return;
	}
	const outcome = await postDrainBatch(drain, lines, containerName);
	await recordLogDrainDelivery(drain.id, {
		status: outcome.status,
		lines: lines.length,
		attempts: outcome.attempts,
		lastError: outcome.error,
		responseStatus: outcome.responseStatus,
	});
	await updateLogDrainCursor(drain.id, windowEnd);
};

export const testLogDrain = async (drain: LogDrain): Promise<LogDrainTestResult> => {
	const target = await resolveDrainTarget(drain);
	const lines = [`dequel log drain test ${new Date().toISOString()}`];
	const outcome = await postDrainBatch(drain, lines, target?.containerName ?? null);
	const delivery = await recordLogDrainDelivery(drain.id, {
		status: outcome.status,
		lines: lines.length,
		attempts: outcome.attempts,
		lastError: outcome.error,
		responseStatus: outcome.responseStatus,
	});
	return {
		status: outcome.status,
		responseStatus: outcome.responseStatus,
		error: outcome.error,
		attempts: outcome.attempts,
		deliveryId: delivery.id,
	};
};

class LogDrainScheduler {
	private interval: ReturnType<typeof setInterval> | null = null;
	private ticking = false;
	private nextDue = new Map<string, number>();

	start() {
		if (this.interval) return;
		console.log("[LogDrains] Scheduler started");
		this.interval = setInterval(() => this.tick(), TICK_INTERVAL_MS);
	}

	stop() {
		if (this.interval) {
			clearInterval(this.interval);
			this.interval = null;
		}
	}

	private async tick() {
		if (this.ticking) return;
		this.ticking = true;
		try {
			const drains = await listEnabledLogDrains();
			const nowMs = Date.now();
			for (const drain of drains) {
				try {
					if (nowMs < (this.nextDue.get(drain.id) ?? 0)) continue;
					this.nextDue.set(drain.id, nowMs + drain.batchSeconds * 1000);
					await runDrainBatch(drain);
				} catch (err) {
					console.error(`[LogDrains] Failed to deliver drain ${drain.id}:`, err);
				}
			}
		} catch (err) {
			console.error("[LogDrains] Tick error:", err);
		} finally {
			this.ticking = false;
		}
	}
}

export const logDrainScheduler = new LogDrainScheduler();

export const startLogDrainScheduler = () => logDrainScheduler.start();
