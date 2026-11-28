import type { CreateMountPayload, Mount, MountBackup, UpdateMountPayload } from "../types";
import { apiFetch, BASE } from "./http";

export const listMounts = (projectId: string) => apiFetch<Mount[]>(`/projects/${projectId}/mounts`);

export const createMount = (projectId: string, data: CreateMountPayload) =>
	apiFetch<Mount>(`/projects/${projectId}/mounts`, {
		method: "POST",
		body: JSON.stringify(data),
	});

export const updateMount = (id: string, data: UpdateMountPayload) =>
	apiFetch<Mount>(`/mounts/${id}`, {
		method: "PATCH",
		body: JSON.stringify(data),
	});

export const deleteMount = (id: string) =>
	apiFetch<void>(`/mounts/${id}`, {
		method: "DELETE",
	});

export const backupMount = (id: string) =>
	apiFetch<MountBackup>(`/mounts/${id}/backup`, {
		method: "POST",
	});

export const listMountBackups = (id: string) => apiFetch<MountBackup[]>(`/mounts/${id}/backups`);

export const restoreMountBackup = (id: string, backupId: string) =>
	apiFetch<{ restored: boolean }>(`/mounts/${id}/restore/${backupId}`, {
		method: "POST",
	});

export const pruneMount = (id: string) =>
	apiFetch<void>(`/mounts/${id}/prune`, {
		method: "POST",
	});

export const mountBackupDownloadUrl = (id: string, backupId: string) =>
	`${BASE}/mounts/${id}/backups/${backupId}/download`;
