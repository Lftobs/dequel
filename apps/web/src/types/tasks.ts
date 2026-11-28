export type TaskOverlap = "skip" | "allow";
export type TaskRunStatus = "running" | "succeeded" | "failed" | "skipped";
export type TaskRunTrigger = "schedule" | "manual";

export interface ScheduledTask {
	id: string;
	projectId: string;
	environmentId: string | null;
	environmentName: string | null;
	environmentSlug: string | null;
	name: string;
	command: string;
	cron: string;
	overlap: TaskOverlap;
	enabled: boolean;
	retentionRuns: number;
	nextRunAt: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface TaskRun {
	id: string;
	taskId: string;
	status: TaskRunStatus;
	trigger: TaskRunTrigger;
	output: string | null;
	exitCode: number | null;
	containerName: string | null;
	startedAt: string;
	finishedAt: string | null;
}

export interface TaskRunOutcome {
	skipped: boolean;
	run: TaskRun | null;
	reason: string | null;
}

export interface CreateTaskPayload {
	name: string;
	command: string;
	cron?: string;
	environmentId?: string | null;
	overlap?: TaskOverlap;
	enabled?: boolean;
	retentionRuns?: number;
}

export interface UpdateTaskPayload {
	name?: string;
	command?: string;
	cron?: string;
	overlap?: TaskOverlap;
	enabled?: boolean;
	retentionRuns?: number;
}
