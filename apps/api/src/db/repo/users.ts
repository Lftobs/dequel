import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { CreateLocalUserInput, User } from "../../types";
import { getDb } from "../db-provider";
import { users } from "../schema";
import { now } from "./helpers";

export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;
export const MIN_PASSWORD_LENGTH = 8;

export class UserValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "UserValidationError";
	}
}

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
