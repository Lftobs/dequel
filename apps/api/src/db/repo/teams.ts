import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import type {
	CreateTeamInput,
	InvitationLookup,
	Team,
	TeamInvitation,
	TeamInvitationWithInviter,
	TeamMember,
	TeamWithMembership,
	UserTeam,
} from "../../types";
import { getDb } from "../db-provider";
import { teamInvitations, teamMembers, teams, users } from "../schema";
import { getRowsAffected, now } from "./helpers";

export const TEAM_SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const TEAM_ROLES = new Set(["owner", "admin", "member"]);
const INVITATION_ROLES = new Set(["admin", "member"]);

export class TeamValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TeamValidationError";
	}
}

export class LastTeamOwnerError extends Error {
	constructor(message = "The last team owner cannot be removed or demoted") {
		super(message);
		this.name = "LastTeamOwnerError";
	}
}

const mapTeam = (row: typeof teams.$inferSelect): Team => ({
	id: row.id,
	name: row.name,
	slug: row.slug,
	createdAt: row.createdAt.toISOString(),
	updatedAt: row.updatedAt.toISOString(),
});

const mapInvitation = (row: typeof teamInvitations.$inferSelect): TeamInvitation => ({
	id: row.id,
	teamId: row.teamId,
	email: row.email,
	role: row.role,
	invitedBy: row.invitedBy,
	expiresAt: row.expiresAt.toISOString(),
	acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
	createdAt: row.createdAt.toISOString(),
});

const hashToken = async (token: string): Promise<string> => {
	const encoder = new TextEncoder();
	const hashBuffer = await crypto.subtle.digest("SHA-256", encoder.encode(token));
	const hashArray = Array.from(new Uint8Array(hashBuffer));
	return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
};

const deriveSlug = (name: string): string =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 63);

const resolveSlug = (name: string, slug?: string): string => {
	const candidate = (slug?.trim() ? slug.trim() : deriveSlug(name)).toLowerCase();
	if (!TEAM_SLUG_PATTERN.test(candidate)) {
		throw new TeamValidationError("slug must match [a-z0-9][a-z0-9._-]*");
	}
	return candidate;
};

const countTeamOwners = async (teamId: string): Promise<number> => {
	const db = await getDb();
	const [row] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.role, "owner")))
		.execute();
	return Number(row?.n ?? 0);
};

export const createTeam = async (input: CreateTeamInput): Promise<Team> => {
	const name = input.name?.trim();
	if (!name) throw new TeamValidationError("name is required");
	const slug = resolveSlug(name, input.slug);
	const db = await getDb();
	const [existing] = await db.select({ id: teams.id }).from(teams).where(eq(teams.slug, slug)).execute();
	if (existing) throw new TeamValidationError(`Team slug "${slug}" already exists`);
	const id = randomUUID();
	const timestamp = now();
	await db.insert(teams).values({ id, name, slug, createdAt: timestamp, updatedAt: timestamp }).execute();
	const [row] = await db.select().from(teams).where(eq(teams.id, id)).execute();
	return mapTeam(row);
};

export const listTeams = async (): Promise<Team[]> => {
	const db = await getDb();
	const rows = await db.select().from(teams).orderBy(asc(teams.createdAt)).execute();
	return rows.map(mapTeam);
};

export const getTeamById = async (id: string): Promise<Team | null> => {
	const db = await getDb();
	const [row] = await db.select().from(teams).where(eq(teams.id, id)).execute();
	return row ? mapTeam(row) : null;
};

export const updateTeam = async (id: string, patch: { name?: string; slug?: string }): Promise<Team | null> => {
	const team = await getTeamById(id);
	if (!team) return null;
	const updates: Record<string, unknown> = { updatedAt: now() };
	if (patch.name !== undefined) {
		const name = patch.name?.trim();
		if (!name) throw new TeamValidationError("name cannot be empty");
		updates.name = name;
	}
	if (patch.slug !== undefined) {
		const slug = resolveSlug(String(updates.name ?? team.name), patch.slug);
		if (slug !== team.slug) {
			const db = await getDb();
			const [existing] = await db.select({ id: teams.id }).from(teams).where(eq(teams.slug, slug)).execute();
			if (existing) throw new TeamValidationError(`Team slug "${slug}" already exists`);
		}
		updates.slug = slug;
	}
	const db = await getDb();
	await db.update(teams).set(updates).where(eq(teams.id, id)).execute();
	return getTeamById(id);
};

export const deleteTeam = async (id: string): Promise<boolean> => {
	const db = await getDb();
	return getRowsAffected(await db.delete(teams).where(eq(teams.id, id)).execute()) > 0;
};

export const addTeamMember = async (teamId: string, userId: string, role = "member"): Promise<TeamMember> => {
	if (!TEAM_ROLES.has(role)) throw new TeamValidationError("role must be owner, admin, or member");
	const db = await getDb();
	const [team] = await db.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).execute();
	if (!team) throw new TeamValidationError("Team not found");
	const [existing] = await db
		.select({ id: teamMembers.id })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
		.execute();
	if (existing) throw new TeamValidationError("User is already a member of this team");
	const id = randomUUID();
	const timestamp = now();
	try {
		await db.insert(teamMembers).values({ id, teamId, userId, role, createdAt: timestamp }).execute();
	} catch (err) {
		const e = err as { code?: string; cause?: { code?: string } };
		if (e?.code === "23505" || e?.cause?.code === "23505") {
			throw new TeamValidationError("User is already a member of this team");
		}
		throw err;
	}
	return (await listTeamMembers(teamId)).find((m) => m.userId === userId) as TeamMember;
};

export const listTeamMembers = async (teamId: string): Promise<TeamMember[]> => {
	const db = await getDb();
	const rows = await db
		.select({
			teamId: teamMembers.teamId,
			userId: teamMembers.userId,
			role: teamMembers.role,
			username: users.username,
			displayName: users.displayName,
			email: users.email,
			joinedAt: teamMembers.createdAt,
		})
		.from(teamMembers)
		.innerJoin(users, eq(teamMembers.userId, users.id))
		.where(eq(teamMembers.teamId, teamId))
		.orderBy(asc(teamMembers.createdAt))
		.execute();
	return rows.map((row) => ({
		teamId: row.teamId,
		userId: row.userId,
		role: row.role,
		username: row.username,
		displayName: row.displayName ?? null,
		email: row.email ?? null,
		joinedAt: row.joinedAt.toISOString(),
	}));
};

export const updateTeamMemberRole = async (
	teamId: string,
	userId: string,
	role: string,
): Promise<TeamMember | null> => {
	if (!TEAM_ROLES.has(role)) throw new TeamValidationError("role must be owner, admin, or member");
	const db = await getDb();
	const [existing] = await db
		.select({ role: teamMembers.role })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
		.execute();
	if (!existing) return null;
	if (existing.role === "owner" && role !== "owner" && (await countTeamOwners(teamId)) === 1) {
		throw new LastTeamOwnerError();
	}
	await db
		.update(teamMembers)
		.set({ role })
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
		.execute();
	return (await listTeamMembers(teamId)).find((m) => m.userId === userId) ?? null;
};

export const removeTeamMember = async (teamId: string, userId: string): Promise<boolean> => {
	const db = await getDb();
	const [existing] = await db
		.select({ role: teamMembers.role })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
		.execute();
	if (!existing) return false;
	if (existing.role === "owner" && (await countTeamOwners(teamId)) === 1) {
		throw new LastTeamOwnerError();
	}
	return (
		getRowsAffected(
			await db
				.delete(teamMembers)
				.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
				.execute(),
		) > 0
	);
};

export const listTeamsForUser = async (userId: string): Promise<UserTeam[]> => {
	const db = await getDb();
	const rows = await db
		.select({ id: teams.id, name: teams.name, slug: teams.slug, role: teamMembers.role })
		.from(teamMembers)
		.innerJoin(teams, eq(teamMembers.teamId, teams.id))
		.where(eq(teamMembers.userId, userId))
		.orderBy(asc(teams.createdAt))
		.execute();
	return rows.map((row) => ({ id: row.id, name: row.name, slug: row.slug, role: row.role }));
};

export const getTeamMembership = async (teamId: string, userId: string): Promise<string | null> => {
	const db = await getDb();
	const [row] = await db
		.select({ role: teamMembers.role })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
		.execute();
	return row?.role ?? null;
};

export const countTeamMembers = async (teamId: string): Promise<number> => {
	const db = await getDb();
	const [row] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(teamMembers)
		.where(eq(teamMembers.teamId, teamId))
		.execute();
	return Number(row?.n ?? 0);
};

export const listTeamsWithMembership = async (userId: string): Promise<TeamWithMembership[]> => {
	const db = await getDb();
	const teamRows = await db.select().from(teams).orderBy(asc(teams.createdAt)).execute();
	const countRows = await db
		.select({ teamId: teamMembers.teamId, n: sql<number>`count(*)::int` })
		.from(teamMembers)
		.groupBy(teamMembers.teamId)
		.execute();
	const counts = new Map(countRows.map((row) => [row.teamId, Number(row.n)]));
	const roles = new Map((await listTeamsForUser(userId)).map((team) => [team.id, team.role]));
	return teamRows.map((row) => ({
		id: row.id,
		name: row.name,
		slug: row.slug,
		memberCount: counts.get(row.id) ?? 0,
		callerRole: roles.get(row.id) ?? null,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	}));
};

export const createInvitation = async (
	teamId: string,
	email: string,
	role = "member",
	invitedBy: string,
): Promise<{ invitation: TeamInvitation; rawToken: string }> => {
	const normalizedEmail = email?.trim().toLowerCase();
	if (!normalizedEmail) throw new TeamValidationError("email is required");
	if (!INVITATION_ROLES.has(role)) throw new TeamValidationError("invitation role must be admin or member");
	const db = await getDb();
	const [team] = await db.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).execute();
	if (!team) throw new TeamValidationError("Team not found");
	const rawToken = `dqi_${randomBytes(32).toString("hex")}`;
	const tokenHash = await hashToken(rawToken);
	const id = randomUUID();
	const timestamp = now();
	await db
		.insert(teamInvitations)
		.values({
			id,
			teamId,
			email: normalizedEmail,
			role,
			tokenHash,
			invitedBy,
			expiresAt: new Date(timestamp.getTime() + INVITATION_TTL_MS),
			acceptedAt: null,
			createdAt: timestamp,
		})
		.execute();
	const [row] = await db.select().from(teamInvitations).where(eq(teamInvitations.id, id)).execute();
	return { invitation: mapInvitation(row), rawToken };
};

export const getInvitationByToken = async (rawToken: string): Promise<InvitationLookup> => {
	const trimmed = rawToken?.trim();
	if (!trimmed) return { status: "not_found" };
	const tokenHash = await hashToken(trimmed);
	const db = await getDb();
	const [row] = await db.select().from(teamInvitations).where(eq(teamInvitations.tokenHash, tokenHash)).execute();
	if (!row) return { status: "not_found" };
	if (row.acceptedAt) return { status: "used" };
	if (row.expiresAt.getTime() <= Date.now()) return { status: "expired" };
	return { status: "valid", invitation: mapInvitation(row) };
};

export const acceptInvitation = async (id: string): Promise<boolean> => {
	const db = await getDb();
	return (
		getRowsAffected(
			await db
				.update(teamInvitations)
				.set({ acceptedAt: now() })
				.where(and(eq(teamInvitations.id, id), isNull(teamInvitations.acceptedAt)))
				.execute(),
		) > 0
	);
};

export const revokeInvitation = async (id: string): Promise<boolean> => {
	const db = await getDb();
	return getRowsAffected(await db.delete(teamInvitations).where(eq(teamInvitations.id, id)).execute()) > 0;
};

export const getInvitationById = async (id: string): Promise<TeamInvitation | null> => {
	const db = await getDb();
	const [row] = await db.select().from(teamInvitations).where(eq(teamInvitations.id, id)).execute();
	return row ? mapInvitation(row) : null;
};

export const listTeamInvitations = async (
	teamId: string,
	includeHistory = false,
): Promise<TeamInvitationWithInviter[]> => {
	const db = await getDb();
	const conditions = [eq(teamInvitations.teamId, teamId)];
	if (!includeHistory) {
		conditions.push(isNull(teamInvitations.acceptedAt));
		conditions.push(gt(teamInvitations.expiresAt, now()));
	}
	const rows = await db
		.select({ invitation: teamInvitations, invitedByUsername: users.username })
		.from(teamInvitations)
		.leftJoin(users, eq(teamInvitations.invitedBy, users.id))
		.where(and(...conditions))
		.orderBy(asc(teamInvitations.createdAt))
		.execute();
	return rows.map((row) => ({
		...mapInvitation(row.invitation),
		invitedByUsername: row.invitedByUsername ?? null,
	}));
};
