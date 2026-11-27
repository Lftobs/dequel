import { randomUUID } from "node:crypto";
import { asc, eq, sql } from "drizzle-orm";
import type { CreateLocalUserInput, User, UserWithTeamCount } from "../../types";
import { getDb } from "../db-provider";
import { teamMembers, users } from "../schema";
import { now } from "./helpers";

export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;
export const MIN_PASSWORD_LENGTH = 8;

export class UserValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "UserValidationError";
	}
}

export class LastInstanceOwnerError extends Error {
	constructor(message = "The last instance owner cannot be demoted or disabled") {
		super(message);
		this.name = "LastInstanceOwnerError";
	}
}

const INSTANCE_ROLES = new Set(["owner", "admin", "member"]);

const countInstanceOwners = async (): Promise<number> => {
	const db = await getDb();
	const [row] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(users)
		.where(eq(users.instanceRole, "owner"))
		.execute();
	return Number(row?.n ?? 0);
};

export const assertValidUsername = (usernameInput: string): string => {
	const username = normalizeUsername(usernameInput);
	if (!USERNAME_PATTERN.test(username)) {
		throw new UserValidationError("username must be 3-32 characters of letters, numbers, dots, dashes, or underscores");
	}
	return username;
};

export const assertValidPassword = (password: string): void => {
	if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
		throw new UserValidationError(`password must be at least ${MIN_PASSWORD_LENGTH} characters`);
	}
};

const mapUser = (row: typeof users.$inferSelect): User => ({
	id: row.id,
	username: row.username,
	displayName: row.displayName ?? null,
	email: row.email ?? null,
	authProvider: row.authProvider,
	instanceRole: row.instanceRole,
	disabledAt: row.disabledAt ? row.disabledAt.toISOString() : null,
	createdAt: row.createdAt.toISOString(),
	updatedAt: row.updatedAt.toISOString(),
});

export const normalizeUsername = (username: string): string => username.trim().toLowerCase();

const isUniqueViolation = (err: unknown): boolean => {
	const e = err as { code?: string; cause?: { code?: string } };
	return e?.code === "23505" || e?.cause?.code === "23505";
};

export const getUserById = async (id: string): Promise<User | null> => {
	const db = await getDb();
	const [row] = await db.select().from(users).where(eq(users.id, id)).execute();
	return row ? mapUser(row) : null;
};

export const getUserByUsername = async (username: string): Promise<User | null> => {
	const normalized = normalizeUsername(username);
	if (!normalized) return null;
	const db = await getDb();
	const [row] = await db.select().from(users).where(sql`lower(${users.username}) = ${normalized}`).execute();
	return row ? mapUser(row) : null;
};

export const findOrCreatePamUser = async (usernameInput: string): Promise<User> => {
	const username = normalizeUsername(usernameInput);
	if (!username) throw new UserValidationError("username is required");
	const existing = await getUserByUsername(username);
	if (existing) return existing;
	const db = await getDb();
	const [owner] = await db
		.select({ id: users.id })
		.from(users)
		.where(eq(users.instanceRole, "owner"))
		.limit(1)
		.execute();
	const instanceRole = owner ? "member" : "owner";
	const id = randomUUID();
	const timestamp = now();
	try {
		await db
			.insert(users)
			.values({
				id,
				username,
				displayName: null,
				email: null,
				passwordHash: null,
				authProvider: "pam",
				instanceRole,
				createdAt: timestamp,
				updatedAt: timestamp,
			})
			.execute();
	} catch (err) {
		if (isUniqueViolation(err)) {
			const raced = await getUserByUsername(username);
			if (raced) return raced;
		}
		throw err;
	}
	const [row] = await db.select().from(users).where(eq(users.id, id)).execute();
	return mapUser(row);
};

export const createLocalUser = async (input: CreateLocalUserInput): Promise<User> => {
	const username = assertValidUsername(input.username);
	assertValidPassword(input.password);
	if (await getUserByUsername(username)) throw new UserValidationError("Username already exists");
	const passwordHash = await Bun.password.hash(input.password, { algorithm: "argon2id" });
	const id = randomUUID();
	const timestamp = now();
	const db = await getDb();
	try {
		await db
			.insert(users)
			.values({
				id,
				username,
				displayName: input.displayName?.trim() || null,
				email: input.email?.trim().toLowerCase() || null,
				passwordHash,
				authProvider: "local",
				instanceRole: "member",
				createdAt: timestamp,
				updatedAt: timestamp,
			})
			.execute();
	} catch (err) {
		if (isUniqueViolation(err)) throw new UserValidationError("Username already exists");
		throw err;
	}
	const [row] = await db.select().from(users).where(eq(users.id, id)).execute();
	return mapUser(row);
};

export const verifyLocalUser = async (usernameInput: string, password: string): Promise<User | null> => {
	const normalized = normalizeUsername(usernameInput);
	if (!normalized || !password) return null;
	const db = await getDb();
	const [row] = await db.select().from(users).where(sql`lower(${users.username}) = ${normalized}`).execute();
	if (row?.authProvider !== "local" || !row.passwordHash) return null;
	const valid = await Bun.password.verify(password, row.passwordHash);
	return valid ? mapUser(row) : null;
};

export const listUsers = async (): Promise<UserWithTeamCount[]> => {
	const db = await getDb();
	const userRows = await db.select().from(users).orderBy(asc(users.createdAt)).execute();
	const countRows = await db
		.select({ userId: teamMembers.userId, n: sql<number>`count(*)::int` })
		.from(teamMembers)
		.groupBy(teamMembers.userId)
		.execute();
	const counts = new Map(countRows.map((row) => [row.userId, Number(row.n)]));
	return userRows.map((row) => ({ ...mapUser(row), teamCount: counts.get(row.id) ?? 0 }));
};

export const updateUser = async (
	id: string,
	patch: { instanceRole?: string; disabled?: boolean },
): Promise<User | null> => {
	if (patch.instanceRole !== undefined && !INSTANCE_ROLES.has(patch.instanceRole)) {
		throw new UserValidationError("instanceRole must be owner, admin, or member");
	}
	const db = await getDb();
	const [existing] = await db.select().from(users).where(eq(users.id, id)).execute();
	if (!existing) return null;
	const demoting = patch.instanceRole !== undefined && patch.instanceRole !== "owner";
	if (
		existing.instanceRole === "owner" &&
		(demoting || patch.disabled === true) &&
		(await countInstanceOwners()) === 1
	) {
		throw new LastInstanceOwnerError();
	}
	const updates: Record<string, unknown> = { updatedAt: now() };
	if (patch.instanceRole !== undefined) updates.instanceRole = patch.instanceRole;
	if (patch.disabled !== undefined) updates.disabledAt = patch.disabled ? now() : null;
	await db.update(users).set(updates).where(eq(users.id, id)).execute();
	return getUserById(id);
};
