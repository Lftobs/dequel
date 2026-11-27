import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { setDbProvider } from "../../db/db-provider";
import * as schema from "../../db/schema";
import { createTestPool, truncateAllTables } from "../../db/test-helper";

const TEST_SECRET = "test-jwt-secret-for-testing-purposes-only";
let pool: Pool;

const withPamStub = async (fn: () => Promise<void>) => {
	const original = globalThis.fetch;
	globalThis.fetch = (async () =>
		new Response(JSON.stringify({ ok: true }), {
			status: 200,
			headers: { "content-type": "application/json" },
		})) as typeof fetch;
	try {
		await fn();
	} finally {
		globalThis.fetch = original;
	}
};

const loginRequest = (body: unknown) =>
	new Request("http://localhost/auth/login", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});

beforeAll(async () => {
	pool = createTestPool();
	const db = drizzle(pool, { schema });
	setDbProvider(async () => db);
	const { initAuth } = await import("../../utils/auth");
	initAuth(TEST_SECRET);
	const usersTable = await pool.query(
		`SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users'`,
	);
	if ((usersTable.rowCount ?? 0) === 0) {
		const sql44 = await readFile(join(import.meta.dir, "../../db/migrations/0044_wave2_teams.sql"), "utf8");
		await pool.query(sql44);
	}
	const sql45 = await readFile(join(import.meta.dir, "../../db/migrations/0045_wave2_totp.sql"), "utf8");
	await pool.query(sql45);
	const sql46 = await readFile(join(import.meta.dir, "../../db/migrations/0046_wave2_oauth.sql"), "utf8");
	await pool.query(sql46);
});

beforeEach(async () => {
	await truncateAllTables(pool);
});

afterAll(async () => {
	await truncateAllTables(pool);
	await pool.end();
});

describe("auth routes", () => {
	it("GET /auth/me returns expiresIn when access token is valid", async () => {
		const { authRoutes } = await import("../auth/index");
		const { signAccessToken } = await import("../../utils/auth");
		const token = await signAccessToken("testuser");
		const res = await authRoutes.handle(
			new Request("http://localhost/auth/me", {
				headers: {
					cookie: `dequel_session=${token}`,
				},
			}),
		);
		expect(res.status).toBe(200);
		const json = (await res.json()) as {
			status: string;
			data: { authenticated: boolean; username: string; expiresIn: number };
		};
		expect(json.status).toBe("success");
		expect(json.data.authenticated).toBe(true);
		expect(json.data.username).toBe("testuser");
		expect(typeof json.data.expiresIn).toBe("number");
		expect(json.data.expiresIn).toBeGreaterThan(0);
		expect(json.data.expiresIn).toBeLessThanOrEqual(900);
	});

	it("GET /auth/me auto-refreshes when access token is missing but refresh token is valid", async () => {
		const { authRoutes } = await import("../auth/index");
		const { generateRefreshToken, storeRefreshToken } = await import("../../utils/auth");
		const rt = generateRefreshToken();
		await storeRefreshToken("testuser", rt);

		const res = await authRoutes.handle(
			new Request("http://localhost/auth/me", {
				headers: {
					cookie: `dequel_refresh=${rt}`,
				},
			}),
		);
		expect(res.status).toBe(200);
		const json = (await res.json()) as {
			status: string;
			data: { authenticated: boolean; username: string; expiresIn: number };
		};
		expect(json.status).toBe("success");
		expect(json.data.authenticated).toBe(true);
		expect(json.data.username).toBe("testuser");
		expect(json.data.expiresIn).toBe(900);

		const cookies = res.headers.get("set-cookie") || "";
		expect(cookies).toContain("dequel_session=");
		expect(cookies).toContain("dequel_refresh=");
	});

	it("GET /auth/me returns unauthenticated when no valid tokens exist", async () => {
		const { authRoutes } = await import("../auth/index");
		const res = await authRoutes.handle(new Request("http://localhost/auth/me"));
		expect(res.status).toBe(200);
		const json = (await res.json()) as { status: string; data: { authenticated: boolean } };
		expect(json.status).toBe("success");
		expect(json.data.authenticated).toBe(false);
	});

	it("POST /auth/refresh returns expiresIn: 900 and rotates tokens", async () => {
		const { authRoutes } = await import("../auth/index");
		const { generateRefreshToken, storeRefreshToken } = await import("../../utils/auth");
		const rt = generateRefreshToken();
		await storeRefreshToken("testuser", rt);

		const res = await authRoutes.handle(
			new Request("http://localhost/auth/refresh", {
				method: "POST",
				headers: {
					cookie: `dequel_refresh=${rt}`,
				},
			}),
		);
		expect(res.status).toBe(200);
		const json = (await res.json()) as { status: string; data: { username: string; expiresIn: number } };
		expect(json.status).toBe("success");
		expect(json.data.username).toBe("testuser");
		expect(json.data.expiresIn).toBe(900);
	});
});

describe("auth identity binding", () => {
	it("PAM login find-or-creates the user, bootstrapping the first user as instance owner", async () => {
		const { authRoutes } = await import("../auth/index");
		await withPamStub(async () => {
			const res = await authRoutes.handle(loginRequest({ username: "FirstAdmin", password: "host-password" }));
			expect(res.status).toBe(200);
			const json = (await res.json()) as {
				data: { username: string; userId: string; instanceRole: string; expiresIn: number };
			};
			expect(json.data).toMatchObject({ username: "firstadmin", instanceRole: "owner", expiresIn: 900 });
			expect(typeof json.data.userId).toBe("string");
			const cookies = res.headers.get("set-cookie") || "";
			expect(cookies).toContain("dequel_session=");
			expect(cookies).toContain("dequel_refresh=");
			const { rows } = await pool.query("SELECT auth_provider, password_hash, instance_role FROM users");
			expect(rows[0].auth_provider).toBe("pam");
			expect(rows[0].password_hash).toBeNull();
			expect(rows[0].instance_role).toBe("owner");
		});
	});

	it("later PAM users become members and logins are case-insensitive", async () => {
		const { authRoutes } = await import("../auth/index");
		await withPamStub(async () => {
			const first = await authRoutes.handle(loginRequest({ username: "FirstAdmin", password: "x-password" }));
			const firstJson = (await first.json()) as { data: { userId: string; instanceRole: string } };

			const repeat = await authRoutes.handle(loginRequest({ username: "FIRSTADMIN", password: "x-password" }));
			const repeatJson = (await repeat.json()) as { data: { userId: string; instanceRole: string } };
			expect(repeatJson.data.userId).toBe(firstJson.data.userId);
			expect(repeatJson.data.instanceRole).toBe("owner");

			const second = await authRoutes.handle(loginRequest({ username: "SecondUser", password: "x-password" }));
			const secondJson = (await second.json()) as { data: { username: string; instanceRole: string } };
			expect(secondJson.data.username).toBe("seconduser");
			expect(secondJson.data.instanceRole).toBe("member");

			const { rows } = await pool.query("SELECT count(*)::int AS n FROM users");
			expect(rows[0].n).toBe(2);
		});
	});

	it("old JWTs without uid still authenticate and resolve the user by username", async () => {
		const { authRoutes } = await import("../auth/index");
		const { signAccessToken, verifyAccessToken } = await import("../../utils/auth");
		const token = await signAccessToken("legacyuser");
		expect((await verifyAccessToken(token))?.uid).toBeUndefined();

		const res = await authRoutes.handle(
			new Request("http://localhost/auth/me", { headers: { cookie: `dequel_session=${token}` } }),
		);
		expect(res.status).toBe(200);
		const json = (await res.json()) as {
			data: { authenticated: boolean; username: string; userId: string; instanceRole: string; teams: unknown[] };
		};
		expect(json.data.authenticated).toBe(true);
		expect(json.data.username).toBe("legacyuser");
		expect(typeof json.data.userId).toBe("string");
		expect(typeof json.data.instanceRole).toBe("string");
		expect(json.data.teams).toEqual([]);
	});

	it("local login verifies the argon2id password hash", async () => {
		const { authRoutes } = await import("../auth/index");
		const { createLocalUser } = await import("../../db/repo");
		const created = await createLocalUser({
			username: "localdev",
			password: "correct-horse-battery",
			displayName: "Local Dev",
		});
		const { rows } = await pool.query("SELECT password_hash, auth_provider FROM users WHERE id = $1", [created.id]);
		expect(String(rows[0].password_hash).startsWith("$argon2id$")).toBe(true);
		expect(rows[0].auth_provider).toBe("local");

		const bad = await authRoutes.handle(
			loginRequest({ username: "localdev", password: "wrong-password", local: true }),
		);
		expect(bad.status).toBe(401);

		const good = await authRoutes.handle(
			loginRequest({ username: "LOCALDEV", password: "correct-horse-battery", local: true }),
		);
		expect(good.status).toBe(200);
		const json = (await good.json()) as { data: { username: string; userId: string; instanceRole: string } };
		expect(json.data).toMatchObject({ username: "localdev", userId: created.id, instanceRole: "member" });
	});

	it("refuses login and reports unauthenticated for a disabled user", async () => {
		const { authRoutes } = await import("../auth/index");
		const { createLocalUser } = await import("../../db/repo");
		const { signAccessToken } = await import("../../utils/auth");
		const user = await createLocalUser({ username: "disableddev", password: "password123" });
		await pool.query("UPDATE users SET disabled_at = now() WHERE id = $1", [user.id]);

		const login = await authRoutes.handle(
			loginRequest({ username: "disableddev", password: "password123", local: true }),
		);
		expect(login.status).toBe(403);

		const token = await signAccessToken(user.username, user.id);
		const me = await authRoutes.handle(
			new Request("http://localhost/auth/me", { headers: { cookie: `dequel_session=${token}` } }),
		);
		const meJson = (await me.json()) as { data: { authenticated: boolean } };
		expect(meJson.data.authenticated).toBe(false);
	});

	it("GET /auth/me includes userId, instanceRole, and teams", async () => {
		const { authRoutes } = await import("../auth/index");
		const { addTeamMember, createLocalUser, createTeam } = await import("../../db/repo");
		const { signAccessToken } = await import("../../utils/auth");
		const user = await createLocalUser({ username: "teamdev", password: "password123" });
		const team = await createTeam({ name: "Identity Team" });
		await addTeamMember(team.id, user.id, "admin");
		const token = await signAccessToken(user.username, user.id);

		const res = await authRoutes.handle(
			new Request("http://localhost/auth/me", { headers: { cookie: `dequel_session=${token}` } }),
		);
		const json = (await res.json()) as {
			data: { authenticated: boolean; userId: string; instanceRole: string; teams: { role: string }[] };
		};
		expect(json.data.authenticated).toBe(true);
		expect(json.data.userId).toBe(user.id);
		expect(json.data.instanceRole).toBe("member");
		expect(json.data.teams).toEqual([{ id: team.id, name: "Identity Team", slug: "identity-team", role: "admin" }]);
	});

	it("POST /auth/refresh resolves the user and returns userId and instanceRole", async () => {
		const { authRoutes } = await import("../auth/index");
		const { getUserByUsername } = await import("../../db/repo");
		const { generateRefreshToken, storeRefreshToken } = await import("../../utils/auth");
		const rt = generateRefreshToken();
		await storeRefreshToken("refreshuser", rt);

		const res = await authRoutes.handle(
			new Request("http://localhost/auth/refresh", { method: "POST", headers: { cookie: `dequel_refresh=${rt}` } }),
		);
		expect(res.status).toBe(200);
		const json = (await res.json()) as {
			data: { username: string; userId: string; instanceRole: string; expiresIn: number };
		};
		expect(json.data).toMatchObject({ username: "refreshuser", instanceRole: "owner", expiresIn: 900 });
		const row = await getUserByUsername("refreshuser");
		expect(row?.id).toBe(json.data.userId);
	});
});
