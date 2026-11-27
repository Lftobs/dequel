import type { InstanceRole, InstanceUser } from "../types";
import { apiFetch } from "./http";

export const listUsers = () => apiFetch<InstanceUser[]>("/users");
export const updateUser = (id: string, data: { instanceRole?: InstanceRole; disabled?: boolean }) =>
	apiFetch<InstanceUser>(`/users/${id}`, {
		method: "PATCH",
		body: JSON.stringify(data),
	});
