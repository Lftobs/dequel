import type { EnvironmentAccess, GrantInput, ProjectAccess, ResourceGrant } from "../types";
import { apiFetch } from "./http";

export const getProjectAccess = (projectId: string) => apiFetch<ProjectAccess>(`/projects/${projectId}/access`);
export const putProjectAccess = (projectId: string, grants: GrantInput[]) =>
	apiFetch<{ projectId: string; grants: ResourceGrant[] }>(`/projects/${projectId}/access`, {
		method: "PUT",
		body: JSON.stringify({ grants }),
	});
export const getEnvironmentAccess = (projectId: string, environmentId: string) =>
	apiFetch<EnvironmentAccess>(`/projects/${projectId}/environments/${environmentId}/access`);
export const putEnvironmentAccess = (projectId: string, environmentId: string, grants: GrantInput[]) =>
	apiFetch<EnvironmentAccess>(`/projects/${projectId}/environments/${environmentId}/access`, {
		method: "PUT",
		body: JSON.stringify({ grants }),
	});
