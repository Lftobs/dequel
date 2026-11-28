import { randomUUID } from "node:crypto";
import { and, desc, eq, getTableColumns, gte, inArray, notInArray } from "drizzle-orm";
import type {
	CreateTaskInput,
	ScheduledTask,
	TaskRun,
	TaskRunStatus,
	TaskRunTrigger,
	UpdateTaskInput,
} from "../../types";
import { isValidCron, nextCronDueAfter } from "../../utils/cron";
import { getDb } from "../db-provider";
import { environments, scheduledTasks, taskRuns } from "../schema";
import { formatTimestamp, getRowsAffected, now } from "./helpers";

export const TASK_OUTPUT_LIMIT = 200_000;
const FINISHED_STATUSES: TaskRunStatus[] = ["succeeded", "failed", "skipped"];

export class TaskValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TaskValidationError";
	}
}

const taskSelection = {
	...getTableColumns(scheduledTasks),
	environmentName: environments.name,
	environmentSlug: environments.slug,
};

type TaskRow = typeof scheduledTasks.$inferSelect & {
	environmentName?: string | null;
	environmentSlug?: string | null;
};

const mapTask = (row: TaskRow): ScheduledTask => ({
	id: row.id,
	projectId: row.projectId,
	environmentId: row.environmentId,
	environmentName: row.environmentName ?? null,
	environmentSlug: row.environmentSlug ?? null,
	name: row.name,
	command: row.command,
	cron: row.cron,
	overlap: row.overlap as ScheduledTask["overlap"],
	enabled: Boolean(row.enabled),
	retentionRuns: row.retentionRuns,
	nextRunAt: row.enabled ? (nextCronDueAfter(row.cron, new Date())?.toISOString() ?? null) : null,
	createdAt: formatTimestamp(row.createdAt),
	updatedAt: formatTimestamp(row.updatedAt),
});

const mapRun = (row: typeof taskRuns.$inferSelect): TaskRun => ({
	id: row.id,
	taskId: row.taskId,
	status: row.status as TaskRunStatus,
	trigger: row.trigger as TaskRunTrigger,
	output: row.output,
	exitCode: row.exitCode,
	containerName: row.containerName,
	startedAt: formatTimestamp(row.startedAt),
	finishedAt: row.finishedAt ? formatTimestamp(row.finishedAt) : null,
});

const taskQuery = (db: Awaited<ReturnType<typeof getDb>>) =>
	db
		.select(taskSelection)
		.from(scheduledTasks)
		.leftJoin(environments, eq(scheduledTasks.environmentId, environments.id));

const assertRetentionPolicy = (value: number) => {
	if (!Number.isInteger(value) || value < 1) throw new TaskValidationError("retentionRuns must be a positive integer");
};

const assertCron = (value: string) => {
	if (!isValidCron(value)) throw new TaskValidationError("cron must be a valid 5-field cron expression");
};

export const createTask = async (projectId: string, input: CreateTaskInput): Promise<ScheduledTask> => {
	const name = input.name?.trim();
	if (!name) throw new TaskValidationError("name is required");
	const command = input.command?.trim();
	if (!command) throw new TaskValidationError("command is required");
	const cron = input.cron?.trim() || "* * * * *";
	assertCron(cron);
	const overlap = input.overlap ?? "skip";
	if (overlap !== "skip" && overlap !== "allow") throw new TaskValidationError("overlap must be skip or allow");
	const retentionRuns = input.retentionRuns ?? 50;
	assertRetentionPolicy(retentionRuns);

	const db = await getDb();
	let environmentId: string | null = null;
	if (input.environmentId) {
		const [env] = await db
			.select({ id: environments.id, projectId: environments.projectId })
			.from(environments)
			.where(eq(environments.id, input.environmentId))
			.execute();
		if (!env || env.projectId !== projectId)
			throw new TaskValidationError("Environment does not belong to this project");
		environmentId = env.id;
	}

	const id = randomUUID();
	const timestamp = now();
	await db
		.insert(scheduledTasks)
		.values({
			id,
			projectId,
			environmentId,
			name,
			command,
			cron,
			overlap,
			enabled: input.enabled ?? true,
			retentionRuns,
			createdAt: timestamp,
			updatedAt: timestamp,
		})
		.execute();
	const [row] = await taskQuery(db).where(eq(scheduledTasks.id, id)).limit(1).execute();
	return mapTask(row);
};

export const listTasks = async (projectId: string): Promise<ScheduledTask[]> => {
	const db = await getDb();
	const rows = await taskQuery(db)
		.where(eq(scheduledTasks.projectId, projectId))
		.orderBy(desc(scheduledTasks.createdAt))
		.execute();
	return rows.map(mapTask);
};

export const listEnabledTasks = async (): Promise<ScheduledTask[]> => {
	const db = await getDb();
	const rows = await taskQuery(db).where(eq(scheduledTasks.enabled, true)).execute();
	return rows.map(mapTask);
};

export const getTaskById = async (id: string): Promise<ScheduledTask | null> => {
	const db = await getDb();
	const [row] = await taskQuery(db).where(eq(scheduledTasks.id, id)).limit(1).execute();
	return row ? mapTask(row) : null;
};

export const updateTask = async (id: string, patch: UpdateTaskInput): Promise<ScheduledTask | null> => {
	if (!(await getTaskById(id))) return null;
	const updates: Record<string, unknown> = { updatedAt: now() };
	if (patch.name !== undefined) {
		const name = patch.name.trim();
		if (!name) throw new TaskValidationError("name cannot be empty");
		updates.name = name;
	}
	if (patch.command !== undefined) {
		const command = patch.command.trim();
		if (!command) throw new TaskValidationError("command cannot be empty");
		updates.command = command;
	}
	if (patch.cron !== undefined) {
		const cron = patch.cron.trim();
		if (!cron) throw new TaskValidationError("cron cannot be empty");
		assertCron(cron);
		updates.cron = cron;
	}
	if (patch.overlap !== undefined) {
		if (patch.overlap !== "skip" && patch.overlap !== "allow")
			throw new TaskValidationError("overlap must be skip or allow");
		updates.overlap = patch.overlap;
	}
	if (patch.enabled !== undefined) updates.enabled = Boolean(patch.enabled);
	if (patch.retentionRuns !== undefined) assertRetentionPolicy(patch.retentionRuns);
	const db = await getDb();
	await db.update(scheduledTasks).set(updates).where(eq(scheduledTasks.id, id)).execute();
	return getTaskById(id);
};

export const deleteTask = async (id: string): Promise<boolean> => {
	const db = await getDb();
	return getRowsAffected(await db.delete(scheduledTasks).where(eq(scheduledTasks.id, id)).execute()) > 0;
};

export const recordTaskRunStart = async (taskId: string, trigger: TaskRunTrigger): Promise<TaskRun> => {
	const db = await getDb();
	const id = randomUUID();
	const timestamp = now();
	await db.insert(taskRuns).values({ id, taskId, trigger, status: "running", startedAt: timestamp }).execute();
	const [row] = await db.select().from(taskRuns).where(eq(taskRuns.id, id)).limit(1).execute();
	return mapRun(row);
};

export const recordTaskFinish = async (
	runId: string,
	outcome: { status: TaskRunStatus; exitCode: number | null; output: string | null; containerName?: string | null },
): Promise<TaskRun | null> => {
	const db = await getDb();
	const output = outcome.output === null ? null : outcome.output.slice(0, TASK_OUTPUT_LIMIT);
	const updates: Record<string, unknown> = {
		status: outcome.status,
		exitCode: outcome.exitCode,
		output,
		finishedAt: now(),
	};
	if (outcome.containerName !== undefined) updates.containerName = outcome.containerName;
	await db
		.update(taskRuns)
		.set(updates)
		.where(and(eq(taskRuns.id, runId), eq(taskRuns.status, "running")))
		.execute();
	const [row] = await db.select().from(taskRuns).where(eq(taskRuns.id, runId)).limit(1).execute();
	return row ? mapRun(row) : null;
};

export const markTaskSkipped = async (taskId: string, trigger: TaskRunTrigger, reason: string): Promise<TaskRun> => {
	const db = await getDb();
	const id = randomUUID();
	const timestamp = now();
	await db
		.insert(taskRuns)
		.values({
			id,
			taskId,
			trigger,
			status: "skipped",
			output: reason.slice(0, TASK_OUTPUT_LIMIT),
			startedAt: timestamp,
			finishedAt: timestamp,
		})
		.execute();
	const [row] = await db.select().from(taskRuns).where(eq(taskRuns.id, id)).limit(1).execute();
	return mapRun(row);
};

export const listRuns = async (taskId: string, limit = 50): Promise<TaskRun[]> => {
	const db = await getDb();
	const rows = await db
		.select()
		.from(taskRuns)
		.where(eq(taskRuns.taskId, taskId))
		.orderBy(desc(taskRuns.startedAt))
		.limit(limit)
		.execute();
	return rows.map(mapRun);
};

export const pruneFinishedRuns = async (taskId: string, retention: number): Promise<number> => {
	const db = await getDb();
	const keep = await db
		.select({ id: taskRuns.id })
		.from(taskRuns)
		.where(and(eq(taskRuns.taskId, taskId), inArray(taskRuns.status, FINISHED_STATUSES)))
		.orderBy(desc(taskRuns.startedAt))
		.limit(retention)
		.execute();
	const keepIds = keep.map((row) => row.id);
	const conditions = [eq(taskRuns.taskId, taskId), inArray(taskRuns.status, FINISHED_STATUSES)];
	if (keepIds.length === 0) {
		const result = await db
			.delete(taskRuns)
			.where(and(...conditions))
			.execute();
		return getRowsAffected(result);
	}
	const result = await db
		.delete(taskRuns)
		.where(and(...conditions, notInArray(taskRuns.id, keepIds)))
		.execute();
	return getRowsAffected(result);
};

export const hasRunningTaskRun = async (taskId: string): Promise<boolean> => {
	const db = await getDb();
	const [row] = await db
		.select({ id: taskRuns.id })
		.from(taskRuns)
		.where(and(eq(taskRuns.taskId, taskId), eq(taskRuns.status, "running")))
		.limit(1)
		.execute();
	return Boolean(row);
};

export const hasTaskRunStartedSince = async (taskId: string, since: Date): Promise<boolean> => {
	const db = await getDb();
	const [row] = await db
		.select({ id: taskRuns.id })
		.from(taskRuns)
		.where(and(eq(taskRuns.taskId, taskId), gte(taskRuns.startedAt, since)))
		.limit(1)
		.execute();
	return Boolean(row);
};

export const failInterruptedTaskRuns = async (): Promise<number> => {
	const db = await getDb();
	const result = await db
		.update(taskRuns)
		.set({ status: "failed", output: "run interrupted by server restart", finishedAt: now() })
		.where(eq(taskRuns.status, "running"))
		.execute();
	return getRowsAffected(result);
};
