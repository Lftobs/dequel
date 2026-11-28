import type {
	CreateDrainPayload,
	LogDrain,
	LogDrainDelivery,
	LogDrainTestResult,
	UpdateDrainPayload,
} from "../types/log-drains";
import { apiFetch } from "./http";

export const listLogDrains = (projectId: string) => apiFetch<LogDrain[]>(`/projects/${projectId}/log-drains`);

export const createLogDrain = (projectId: string, data: CreateDrainPayload) =>
	apiFetch<LogDrain>(`/projects/${projectId}/log-drains`, {
		method: "POST",
		body: JSON.stringify(data),
	});

export const updateLogDrain = (id: string, data: UpdateDrainPayload) =>
	apiFetch<LogDrain>(`/log-drains/${id}`, {
		method: "PATCH",
		body: JSON.stringify(data),
	});

export const deleteLogDrain = (id: string) =>
	apiFetch<void>(`/log-drains/${id}`, {
		method: "DELETE",
	});

export const testLogDrain = (id: string) =>
	apiFetch<LogDrainTestResult>(`/log-drains/${id}/test`, {
		method: "POST",
	});

export const listLogDrainDeliveries = (id: string) => apiFetch<LogDrainDelivery[]>(`/log-drains/${id}/deliveries`);
