import type { CreateTaskPayload, ScheduledTask, TaskRun, TaskRunOutcome, UpdateTaskPayload } from "../types/tasks";
import { apiFetch } from "./http";

export const listTasks = (projectId: string) => apiFetch<ScheduledTask[]>(`/projects/${projectId}/tasks`);

export const createTask = (projectId: string, data: CreateTaskPayload) =>
	apiFetch<ScheduledTask>(`/projects/${projectId}/tasks`, {
		method: "POST",
		body: JSON.stringify(data),
	});

export const updateTask = (id: string, data: UpdateTaskPayload) =>
	apiFetch<ScheduledTask>(`/tasks/${id}`, {
		method: "PATCH",
		body: JSON.stringify(data),
	});

export const deleteTask = (id: string) =>
	apiFetch<void>(`/tasks/${id}`, {
		method: "DELETE",
	});

export const triggerTaskRun = (id: string) =>
	apiFetch<TaskRunOutcome>(`/tasks/${id}/run`, {
		method: "POST",
	});

export const listTaskRuns = (id: string) => apiFetch<TaskRun[]>(`/tasks/${id}/runs`);
