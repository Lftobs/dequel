import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import type {
	AccessCapabilities,
	GrantAccessInput,
	ResourceAccessGrant,
	ResourceAccessType,
	ResourceAccessRole,
	ResolvedAccessRole,
} from "../../types";
import { getDb } from "../db-provider";
import { projects, resourceAccess, teamMembers, users } from "../schema";
import { getEnvironmentById } from "./environments";
import { getRowsAffected, now } from "./helpers";
import { getUserById } from "./users";

const RESOURCE_TYPES: ReadonlySet<ResourceAccessType> = new Set(["project", "environment"]);
const GRANT_ROLES: ReadonlySet<ResourceAccessRole> = new Set(["admin", "developer", "viewer"]);

const ADMIN_LEVEL_ROLES: ReadonlySet<ResolvedAccessRole> = new Set(["instance_admin", "owner", "admin"]);
const MUTATING_ROLES: ReadonlySet<ResolvedAccessRole> = new Set([...ADMIN_LEVEL_ROLES, "developer"]);

export const NO_ACCESS: AccessCapabilities = { role: "none", canManageGrants: false, canMutate: false, canRead: false };

export class AccessValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "AccessValidationError";
	}
}

const capabilitiesFor = (role: ResolvedAccessRole): AccessCapabilities => ({
	role,
	canRead: role !== "none",
	canMutate: MUTATING_ROLES.has(role),
	canManageGrants: ADMIN_LEVEL_ROLES.has(role),
});

const grantQuery = (db: Awaited<ReturnType<typeof getDb>>) =>
	db
		.select({
			id: resourceAccess.id,
			resourceType: resourceAccess.resourceType,
			resourceId: resourceAccess.resourceId,
			userId: resourceAccess.userId,
			role: resourceAccess.role,
			username: users.username,
			displayName: users.displayName,
			createdAt: resourceAccess.createdAt,
		})
		.from(resourceAccess)
		.innerJoin(users, eq(resourceAccess.userId, users.id));

const mapGrant = (row: {
	id: string;
	resourceType: string;
	resourceId: string;
	userId: string;
	role: string;
	username: string;
	displayName: string | null;
	createdAt: Date;
}): ResourceAccessGrant => ({
	id: row.id,
	resourceType: row.resourceType as ResourceAccessType,
	resourceId: row.resourceId,
	userId: row.userId,
	role: row.role as ResourceAccessRole,
	username: row.username,
	displayName: row.displayName ?? null,
	createdAt: row.createdAt.toISOString(),
});

export const assertResourceExists = async (resourceType: ResourceAccessType, resourceId: string): Promise<void> => {
	if (resourceType === "project") {
		const db = await getDb();
		const [row] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, resourceId)).execute();
		if (!row) throw new AccessValidationError("Project not found");
		return;
	}
	const environment = await getEnvironmentById(resourceId);
	if (!environment) throw new AccessValidationError("Environment not found");
};

export const grantAccess = async (input: GrantAccessInput): Promise<ResourceAccessGrant> => {
	if (!RESOURCE_TYPES.has(input.resourceType)) {
		throw new AccessValidationError("resourceType must be project or environment");
	}
	if (!GRANT_ROLES.has(input.role)) throw new AccessValidationError("role must be admin, developer, or viewer");
	if (!(await getUserById(input.userId))) throw new AccessValidationError("User not found");
	await assertResourceExists(input.resourceType, input.resourceId);
	const db = await getDb();
	const id = randomUUID();
	const timestamp = now();
	await db
		.insert(resourceAccess)
		.values({
			id,
			resourceType: input.resourceType,
			resourceId: input.resourceId,
			userId: input.userId,
			role: input.role,
			createdAt: timestamp,
		})
		.onConflictDoUpdate({
			target: [resourceAccess.resourceType, resourceAccess.resourceId, resourceAccess.userId],
			set: { role: input.role },
		})
		.execute();
	const [row] = await grantQuery(db).where(eq(resourceAccess.id, id)).execute();
	return mapGrant(row);
};

export const revokeAccess = async (
	resourceType: ResourceAccessType,
	resourceId: string,
	userId: string,
): Promise<boolean> => {
	const db = await getDb();
	return (
		getRowsAffected(
			await db
				.delete(resourceAccess)
				.where(
					and(
						eq(resourceAccess.resourceType, resourceType),
						eq(resourceAccess.resourceId, resourceId),
						eq(resourceAccess.userId, userId),
					),
				)
				.execute(),
		) > 0
	);
};

export const listAccess = async (
	resourceType: ResourceAccessType,
	resourceId: string,
): Promise<ResourceAccessGrant[]> => {
	const db = await getDb();
	const rows = await grantQuery(db)
		.where(and(eq(resourceAccess.resourceType, resourceType), eq(resourceAccess.resourceId, resourceId)))
		.orderBy(asc(resourceAccess.createdAt))
		.execute();
	return rows.map(mapGrant);
};

export const listAccessForUser = async (
	userId: string,
	resourceType: ResourceAccessType,
): Promise<ResourceAccessGrant[]> => {
	const db = await getDb();
	const rows = await grantQuery(db)
		.where(and(eq(resourceAccess.resourceType, resourceType), eq(resourceAccess.userId, userId)))
		.orderBy(asc(resourceAccess.createdAt))
		.execute();
	return rows.map(mapGrant);
};

const getDirectGrantRole = async (
	resourceType: ResourceAccessType,
	resourceId: string,
	userId: string,
): Promise<ResourceAccessRole | null> => {
	const db = await getDb();
	const [row] = await db
		.select({ role: resourceAccess.role })
		.from(resourceAccess)
		.where(
			and(
				eq(resourceAccess.resourceType, resourceType),
				eq(resourceAccess.resourceId, resourceId),
				eq(resourceAccess.userId, userId),
			),
		)
		.execute();
	return (row?.role as ResourceAccessRole | undefined) ?? null;
};

const resolveProjectAccess = async (
	userId: string,
	projectId: string | null | undefined,
): Promise<AccessCapabilities> => {
	if (!projectId) return NO_ACCESS;
	const db = await getDb();
	const [row] = await db
		.select({ ownerUserId: projects.ownerUserId, teamId: projects.teamId })
		.from(projects)
		.where(eq(projects.id, projectId))
		.execute();
	if (!row) return NO_ACCESS;
	if (row.ownerUserId === userId) return capabilitiesFor("owner");
	if (row.teamId) {
		const [membership] = await db
			.select({ role: teamMembers.role })
			.from(teamMembers)
			.where(and(eq(teamMembers.teamId, row.teamId), eq(teamMembers.userId, userId)))
			.execute();
		if (membership?.role === "owner") return capabilitiesFor("owner");
		if (membership?.role === "admin") return capabilitiesFor("admin");
		if (membership?.role === "member") return capabilitiesFor("developer");
	}
	const directRole = await getDirectGrantRole("project", projectId, userId);
	if (directRole) return capabilitiesFor(directRole);
	return NO_ACCESS;
};

export const resolveAccess = async (
	userId: string,
	resourceType: ResourceAccessType,
	resourceId: string,
): Promise<AccessCapabilities> => {
	const user = await getUserById(userId);
	if (!user) return NO_ACCESS;
	if (user.instanceRole === "owner" || user.instanceRole === "admin") return capabilitiesFor("instance_admin");
	if (resourceType === "environment") {
		const environment = await getEnvironmentById(resourceId);
		if (!environment) return NO_ACCESS;
		const directRole = await getDirectGrantRole("environment", environment.id, userId);
		if (directRole) return capabilitiesFor(directRole);
		return resolveProjectAccess(userId, environment.projectId);
	}
	return resolveProjectAccess(userId, resourceId);
};

export const listReadableProjectIds = async (userId: string): Promise<Set<string>> => {
	const db = await getDb();
	const teamRows = await db
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(eq(teamMembers.userId, userId))
		.execute();
	const grantRows = await db
		.select({ resourceId: resourceAccess.resourceId })
		.from(resourceAccess)
		.where(and(eq(resourceAccess.resourceType, "project"), eq(resourceAccess.userId, userId)))
		.execute();
	const conditions = [eq(projects.ownerUserId, userId)];
	if (teamRows.length > 0)
		conditions.push(
			inArray(
				projects.teamId,
				teamRows.map((row) => row.teamId),
			),
		);
	if (grantRows.length > 0)
		conditions.push(
			inArray(
				projects.id,
				grantRows.map((row) => row.resourceId),
			),
		);
	const rows = await db
		.select({ id: projects.id })
		.from(projects)
		.where(or(...conditions))
		.execute();
	return new Set(rows.map((row) => row.id));
};
