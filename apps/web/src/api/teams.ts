import type { InvitationCreation, InvitationRole, Team, TeamInvitation, TeamMember, TeamRole } from "../types";
import { apiFetch } from "./http";

export const listTeams = () => apiFetch<Team[]>("/teams");
export const createTeam = (data: { name: string; slug?: string }) =>
	apiFetch<Team>("/teams", {
		method: "POST",
		body: JSON.stringify(data),
	});
export const getTeam = (id: string) => apiFetch<Team>(`/teams/${id}`);
export const updateTeam = (id: string, data: { name?: string; slug?: string }) =>
	apiFetch<Team>(`/teams/${id}`, {
		method: "PATCH",
		body: JSON.stringify(data),
	});
export const deleteTeam = (id: string) =>
	apiFetch<void>(`/teams/${id}`, {
		method: "DELETE",
	});
export const listTeamMembers = (teamId: string) => apiFetch<TeamMember[]>(`/teams/${teamId}/members`);
export const updateTeamMemberRole = (teamId: string, userId: string, role: TeamRole) =>
	apiFetch<TeamMember>(`/teams/${teamId}/members/${userId}`, {
		method: "PATCH",
		body: JSON.stringify({ role }),
	});
export const removeTeamMember = (teamId: string, userId: string) =>
	apiFetch<void>(`/teams/${teamId}/members/${userId}`, {
		method: "DELETE",
	});
export const createTeamInvitation = (teamId: string, data: { email: string; role: InvitationRole }) =>
	apiFetch<InvitationCreation>(`/teams/${teamId}/invitations`, {
		method: "POST",
		body: JSON.stringify(data),
	});
export const listTeamInvitations = (teamId: string, opts?: { all?: boolean }) =>
	apiFetch<TeamInvitation[]>(`/teams/${teamId}/invitations${opts?.all ? "?all=1" : ""}`);
export const revokeInvitation = (id: string) =>
	apiFetch<void>(`/invitations/${id}`, {
		method: "DELETE",
	});
