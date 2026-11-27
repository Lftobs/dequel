export interface User {
	id: string;
	username: string;
	displayName: string | null;
	email: string | null;
	authProvider: string;
	instanceRole: string;
	disabledAt: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface UserWithTeamCount extends User {
	teamCount: number;
}

export interface CreateLocalUserInput {
	username: string;
	password: string;
	displayName?: string | null;
	email?: string | null;
}

export interface Team {
	id: string;
	name: string;
	slug: string;
	createdAt: string;
	updatedAt: string;
}

export interface CreateTeamInput {
	name: string;
	slug?: string;
}

export interface TeamWithMembership extends Team {
	memberCount: number;
	callerRole: string | null;
}

export interface TeamMember {
	teamId: string;
	userId: string;
	role: string;
	username: string;
	displayName: string | null;
	email: string | null;
	joinedAt: string;
}

export interface TeamInvitation {
	id: string;
	teamId: string;
	email: string;
	role: string;
	invitedBy: string;
	expiresAt: string;
	acceptedAt: string | null;
	createdAt: string;
}

export interface TeamInvitationWithInviter extends TeamInvitation {
	invitedByUsername: string | null;
}

export interface UserTeam {
	id: string;
	name: string;
	slug: string;
	role: string;
}

export type InvitationLookup =
	| { status: "valid"; invitation: TeamInvitation }
	| { status: "not_found" }
	| { status: "expired" }
	| { status: "used" };

export type ResourceAccessType = "project" | "environment";

export type ResourceAccessRole = "admin" | "developer" | "viewer";

export type ResolvedAccessRole = "instance_admin" | "owner" | "admin" | "developer" | "viewer" | "none";

export interface AccessCapabilities {
	role: ResolvedAccessRole;
	canManageGrants: boolean;
	canMutate: boolean;
	canRead: boolean;
}

export interface ResourceAccessGrant {
	id: string;
	resourceType: ResourceAccessType;
	resourceId: string;
	userId: string;
	role: ResourceAccessRole;
	username: string;
	displayName: string | null;
	createdAt: string;
}

export interface GrantAccessInput {
	resourceType: ResourceAccessType;
	resourceId: string;
	userId: string;
	role: ResourceAccessRole;
}
