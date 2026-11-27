import type { Environment } from "../types";
import { apiFetch } from "./http";

export const listEnvironments = (projectId: string) => apiFetch<Environment[]>(`/projects/${projectId}/environments`);

export const createEnvironment = (projectId: string, data: { name: string; slug?: string; branch?: string }) =>
	apiFetch<Environment>(`/projects/${projectId}/environments`, {
		method: "POST",
		body: JSON.stringify(data),
	});

export const updateEnvironment = (id: string, data: { name?: string; branch?: string | null }) =>
	apiFetch<Environment>(`/environments/${id}`, {
		method: "PATCH",
		body: JSON.stringify(data),
	});

export const deleteEnvironment = (id: string) =>
	apiFetch<void>(`/environments/${id}`, {
		method: "DELETE",
	});
