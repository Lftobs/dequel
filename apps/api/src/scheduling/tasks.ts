import {
	getLatestRunningDeployment,
	getServerById,
	hasRunningTaskRun,
	hasTaskRunStartedSince,
	listEnabledTasks,
	markTaskSkipped,
	pruneFinishedRuns,
	recordTaskFinish,
	recordTaskRunStart,
} from "../db/repo";
import type { ScheduledTask, Server, TaskRun, TaskRunTrigger } from "../types";
import { isCronDue } from "../utils/cron";
import { dockerExec } from "../utils/docker-run";

const TICK_INTERVAL_MS = 60_000;
const MINUTE_MS = 60_000;
const EXEC_TIMEOUT_MS = 600_000;

export interface TaskRunOutcome {
	skipped: boolean;
	run: TaskRun | null;
	reason: string | null;
}

export const triggerTaskRun = async (task: ScheduledTask, trigger: TaskRunTrigger): Promise<TaskRunOutcome> => {
	if (task.overlap === "skip" && (await hasRunningTaskRun(task.id))) {
		const run = await markTaskSkipped(task.id, trigger, "a run is already in progress");
		return { skipped: true, run, reason: "a run is already in progress" };
	}
	const run = await recordTaskRunStart(task.id, trigger);
	void executeTaskRun(task, run).catch((err: unknown) => {
		console.error(`[Tasks] Run ${run.id} crashed:`, err);
	});
	return { skipped: false, run, reason: null };
};

const resolveTarget = async (
	task: ScheduledTask,
): Promise<{ server: Server; containerName: string } | { error: string }> => {
	const deployment = await getLatestRunningDeployment(task.projectId, task.environmentId);
	if (!deployment) {
		const scope = task.environmentId ? `environment ${task.environmentName ?? task.environmentId}` : "any environment";
		return { error: `No running deployment found for this project (${scope})` };
	}
	const containerName = deployment.containerName ?? `deploy-${deployment.id}`;
	const server = deployment.serverId
		? await getServerById(deployment.serverId).catch(() => null)
		: await getServerById("local");
	if (!server) return { error: `Deployment server ${deployment.serverId ?? "local"} does not exist` };
	return { server, containerName };
};

export const executeTaskRun = async (task: ScheduledTask, run: TaskRun): Promise<void> => {
	const target = await resolveTarget(task);
	if ("error" in target) {
		await recordTaskFinish(run.id, { status: "failed", exitCode: null, output: target.error, containerName: null });
		await pruneFinishedRuns(task.id, task.retentionRuns);
		return;
	}

	const { server, containerName } = target;
	if (server.mode === "agent") {
		await recordTaskFinish(run.id, {
			status: "failed",
			exitCode: null,
			output: `Server "${server.name}" uses agent mode, which does not support scheduled task execution`,
			containerName,
		});
		await pruneFinishedRuns(task.id, task.retentionRuns);
		return;
	}
	if (server.status === "disconnected" || server.status === "failed") {
		await recordTaskFinish(run.id, {
			status: "failed",
			exitCode: null,
			output: `Server "${server.name}" is offline`,
			containerName,
		});
		await pruneFinishedRuns(task.id, task.retentionRuns);
		return;
	}

	try {
		const result = await dockerExec(containerName, ["sh", "-lc", task.command], server, { timeoutMs: EXEC_TIMEOUT_MS });
		const output = [result.stdout, result.stderr].filter(Boolean).join("\n") || "(no output)";
		await recordTaskFinish(run.id, {
			status: result.code === 0 ? "succeeded" : "failed",
			exitCode: result.code,
			output,
			containerName,
		});
	} catch (err: unknown) {
		const message = err instanceof Error ? err.message : String(err);
		await recordTaskFinish(run.id, {
			status: "failed",
			exitCode: null,
			output: `Server "${server.name}": ${message}`,
			containerName,
		});
	}
	await pruneFinishedRuns(task.id, task.retentionRuns);
};

class TaskScheduler {
	private interval: ReturnType<typeof setInterval> | null = null;
	private ticking = false;

	start() {
		if (this.interval) return;
		console.log("[Tasks] Scheduler started (checking every 60s)");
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
			const tasks = await listEnabledTasks();
			const minuteStart = new Date(Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS);
			for (const task of tasks) {
				try {
					if (!isCronDue(task.cron, minuteStart)) continue;
					if (await hasTaskRunStartedSince(task.id, minuteStart)) continue;
					await triggerTaskRun(task, "schedule");
				} catch (err: unknown) {
					console.error(`[Tasks] Failed to schedule task ${task.id}:`, err);
				}
			}
		} catch (err: unknown) {
			console.error("[Tasks] Tick error:", err);
		} finally {
			this.ticking = false;
		}
	}
}

export const taskScheduler = new TaskScheduler();

export const startTaskScheduler = () => taskScheduler.start();
