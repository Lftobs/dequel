export type InstanceRole = "owner" | "admin" | "member";
export type TeamRole = "owner" | "admin" | "member";
export type InvitationRole = "admin" | "member";
export type GrantRole = "admin" | "developer" | "viewer";
export type AuthProvider = "pam" | "local";
export type ResourceType = "project" | "environment";

export interface MeTeam {
	id: string;
	name: string;
	slug: string;
	role: TeamRole;
}

export interface TeamSummary {
	id: string;
	name: string;
	slug: string;
	memberCount: number;
	createdAt: string;
	updatedAt: string;
}

export interface Team extends TeamSummary {
	callerRole: TeamRole | null;
}

export interface TeamMember {
	teamId: string;
	userId: string;
	role: TeamRole;
	username: string;
	displayName: string | null;
	email: string | null;
	joinedAt: string;
}

export interface TeamInvitation {
	id: string;
	teamId: string;
	email: string;
	role: InvitationRole;
	invitedBy: string;
	invitedByUsername: string | null;
	expiresAt: string;
	acceptedAt: string | null;
	createdAt: string;
}

export interface InvitationCreation {
	invitationId: string;
	token: string;
	expiresAt: string;
}

export interface InstanceUser {
	id: string;
	username: string;
	displayName: string | null;
	email: string | null;
	authProvider: AuthProvider;
	instanceRole: InstanceRole;
	disabledAt: string | null;
	teamCount: number;
	createdAt: string;
	updatedAt: string;
}

export interface ResourceGrant {
	id: string;
	resourceType: ResourceType;
	resourceId: string;
	userId: string;
	role: GrantRole;
	username: string;
	displayName: string | null;
	createdAt: string;
}

export interface GrantInput {
	userId: string;
	role: GrantRole;
}

export interface ProjectAccess {
	projectId: string;
	team: TeamSummary | null;
	grants: ResourceGrant[];
}

export interface EnvironmentAccess {
	projectId: string;
	environmentId: string;
	environmentName: string;
	grants: ResourceGrant[];
}

export interface RegisterResponse {
	username: string;
	userId: string;
	instanceRole: InstanceRole;
	teamId: string;
	teamRole: TeamRole;
	expiresIn: number;
}

export interface TotpSetupResponse {
	secret: string;
	otpauthUri: string;
}

export interface TotpEnableResponse {
	recoveryCodes: string[];
}
