import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { setDbProvider } from "../../db/db-provider";
import * as schema from "../../db/schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://dequel:dequel@localhost:5433/dequel";
const RUNNER_JWT_SECRET = "totp-runner-jwt-secret";

const pool = new Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool, { schema });
setDbProvider(async () => db);

const cleanup = async () => {
	await pool.query("DELETE FROM resource_access");
	await pool.query("DELETE FROM team_invitations");
	await pool.query("DELETE FROM team_members");
	await pool.query("DELETE FROM teams");
	await pool.query("DELETE FROM users");
};

const applyMigrations = async () => {
	const usersTable = await pool.query(
		`SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users'`,
	);
	if ((usersTable.rowCount ?? 0) === 0) {
		const sql44 = await readFile(join(import.meta.dir, "../../db/migrations/0044_wave2_teams.sql"), "utf8");
		await pool.query(sql44);
	}
	const sql45 = await readFile(join(import.meta.dir, "../../db/migrations/0045_wave2_totp.sql"), "utf8");
	await pool.query(sql45);
};

try {
	const { initAuth } = await import("../../utils/auth");
	initAuth(RUNNER_JWT_SECRET);
	const { authRoutes } = await import("../auth/index");
	const { signAccessToken, verifyAccessToken } = await import("../../utils/auth");
	const { createLocalUser } = await import("../../db/repo");
	const { currentTotpStep, totpCodeForStep } = await import("../../utils/totp");
	const { decryptValue } = await import("../../utils/crypto");
	const { config } = await import("../../utils/config");

	await applyMigrations();
	await cleanup();

	const results: any = {};

	const user = await createLocalUser({ username: "totpdev", password: "password123", displayName: "Totp Dev" });
	const otherUser = await createLocalUser({ username: "totpnone", password: "password123" });

	const handle = (path: string, init?: RequestInit) => authRoutes.handle(new Request(`http://localhost${path}`, init));
	const json = (res: Response) => res.json() as Promise<any>;
	const body = (data: unknown) => ({
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(data),
	});
	const handleAsUser = (actor: unknown, path: string, init?: RequestInit) => {
		const req = new Request(`http://localhost${path}`, init);
		(req as any).dequelUser = actor;
		return authRoutes.handle(req);
	};
	const freshCode = (secret: string, offset = 0) => totpCodeForStep(secret, currentTotpStep() + offset);
	const wrongCode = (secret: string) => {
		const windowCodes = new Set([-1, 0, 1].map((offset) => freshCode(secret, offset)));
		let candidate = 0;
		while (windowCodes.has(String(candidate).padStart(6, "0"))) candidate += 1;
		return String(candidate).padStart(6, "0");
	};

	const loginBody = body({ username: "totpdev", password: "password123", local: true });
	const plainLogin = await handle("/auth/login", loginBody);
	const plainLoginJson = await json(plainLogin);
	const sessionToken = await signAccessToken(user.username, user.id);
	const meBefore = await handle("/auth/me", { headers: { cookie: `dequel_session=${sessionToken}` } });
	results.plainLogin = {
		status: plainLogin.status,
		data: plainLoginJson.data,
		sessionCookie: (plainLogin.headers.get("set-cookie") || "").includes("dequel_session="),
		meTotpEnabled: (await json(meBefore)).data?.totpEnabled,
	};

	const setupFirst = await handleAsUser(user, "/auth/totp/setup", body({}));
	const setupFirstJson = await json(setupFirst);
	const setupRow = await pool.query(
		"SELECT totp_secret_encrypted, totp_secret_iv, totp_secret_tag, totp_enabled_at FROM users WHERE id = $1",
		[user.id],
	);
	results.setup = {
		status: setupFirst.status,
		secretFormat: /^[A-Z2-7]{32}$/.test(setupFirstJson.data?.secret ?? ""),
		otpauthUri: setupFirstJson.data?.otpauthUri ?? "",
		secretAtRest: setupRow.rows[0].totp_secret_encrypted !== setupFirstJson.data?.secret,
		secretDecrypts:
			decryptValue(
				setupRow.rows[0].totp_secret_encrypted,
				setupRow.rows[0].totp_secret_iv,
				setupRow.rows[0].totp_secret_tag,
				config.envEncryptionKey,
			) === setupFirstJson.data?.secret,
		unconfirmed: setupRow.rows[0].totp_enabled_at === null,
	};

	const setupSecond = await handleAsUser(user, "/auth/totp/setup", body({}));
	const setupSecondJson = await json(setupSecond);
	const rotatedRow = await pool.query("SELECT totp_secret_encrypted FROM users WHERE id = $1", [user.id]);
	results.setupRotated = {
		status: setupSecond.status,
		replaced: setupSecondJson.data?.secret !== setupFirstJson.data?.secret,
		secretAtRest: rotatedRow.rows[0].totp_secret_encrypted !== setupSecondJson.data?.secret,
	};
	const secret = setupSecondJson.data.secret;

	const enableBad = await handleAsUser(user, "/auth/totp/enable", body({ code: wrongCode(secret) }));
	const enableBadRow = await pool.query("SELECT totp_enabled_at FROM users WHERE id = $1", [user.id]);
	results.enableBad = {
		status: enableBad.status,
		message: (await json(enableBad)).message,
		stillUnconfirmed: enableBadRow.rows[0].totp_enabled_at === null,
	};

	const enableRes = await handleAsUser(user, "/auth/totp/enable", body({ code: freshCode(secret) }));
	const enableJson = await json(enableRes);
	const codes: string[] = enableJson.data?.recoveryCodes ?? [];
	const enableRow = await pool.query(
		"SELECT totp_enabled_at, recovery_codes, totp_last_used_step FROM users WHERE id = $1",
		[user.id],
	);
	const storedHashes = enableRow.rows[0].recovery_codes as string[];
	results.enable = {
		status: enableRes.status,
		recoveryCount: codes.length,
		recoveryFormat: codes.every((code) => /^dqr-[0-9a-f]{16}$/.test(code)),
		hashedAtRest:
			storedHashes.length === 10 &&
			storedHashes.every((hash) => /^[0-9a-f]{64}$/.test(hash)) &&
			!storedHashes.some((hash) => codes.includes(hash)),
		enabled: enableRow.rows[0].totp_enabled_at !== null,
		lastUsedStep: enableRow.rows[0].totp_last_used_step,
	};

	const setupWhileEnabled = await handleAsUser(user, "/auth/totp/setup", body({}));
	results.setupWhileEnabled = {
		status: setupWhileEnabled.status,
		message: (await json(setupWhileEnabled)).message,
	};

	const meEnabled = await handle("/auth/me", { headers: { cookie: `dequel_session=${sessionToken}` } });
	results.meEnabled = { totpEnabled: (await json(meEnabled)).data?.totpEnabled };

	const challengeLogin = await handle("/auth/login", loginBody);
	const challengeJson = await json(challengeLogin);
	const challengeToken = challengeJson.data?.totpChallengeToken;
	const claims = await verifyAccessToken(challengeToken);
	results.challenge = {
		status: challengeLogin.status,
		requiresTotp: challengeJson.data?.requiresTotp,
		expiresIn: challengeJson.data?.expiresIn,
		tokenPresent: typeof challengeToken === "string" && challengeToken.length > 20,
		noCookies: challengeLogin.headers.get("set-cookie") === null,
		purpose: (claims as any)?.purpose,
		uid: claims?.uid,
		uidMatches: claims?.uid === user.id,
		ttl: claims ? claims.exp - claims.iat : null,
	};

	const verifyBad = await handle(
		"/auth/totp/verify",
		body({ totpChallengeToken: challengeToken, code: wrongCode(secret) }),
	);
	results.verifyBad = { status: verifyBad.status, message: (await json(verifyBad)).message };

	const loginCode = freshCode(secret, 1);
	const verifyGood = await handle("/auth/totp/verify", body({ totpChallengeToken: challengeToken, code: loginCode }));
	const verifyGoodJson = await json(verifyGood);
	results.verifyGood = {
		status: verifyGood.status,
		data: verifyGoodJson.data,
		sessionCookie: (verifyGood.headers.get("set-cookie") || "").includes("dequel_session="),
		refreshCookie: (verifyGood.headers.get("set-cookie") || "").includes("dequel_refresh="),
	};

	const verifyReplay = await handle("/auth/totp/verify", body({ totpChallengeToken: challengeToken, code: loginCode }));
	results.verifyReplay = { status: verifyReplay.status, message: (await json(verifyReplay)).message };

	const b64url = (buf: Buffer) => buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
	const craftToken = (claims: Record<string, unknown>) => {
		const header = b64url(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })));
		const payload = b64url(Buffer.from(JSON.stringify(claims)));
		const sig = b64url(createHmac("sha256", RUNNER_JWT_SECRET).update(`${header}.${payload}`).digest());
		return `${header}.${payload}.${sig}`;
	};
	const nowSec = Math.floor(Date.now() / 1000);
	const expiredToken = craftToken({ purpose: "totp", uid: user.id, iat: nowSec - 400, exp: nowSec - 100 });
	const verifyExpired = await handle(
		"/auth/totp/verify",
		body({ totpChallengeToken: expiredToken, code: freshCode(secret, 1) }),
	);
	const verifyWrongPurpose = await handle(
		"/auth/totp/verify",
		body({ totpChallengeToken: await signAccessToken(user.username, user.id), code: freshCode(secret, 1) }),
	);
	const verifyMissingToken = await handle("/auth/totp/verify", body({ code: freshCode(secret, 1) }));
	results.verifyChallengeGuards = {
		expiredStatus: verifyExpired.status,
		expiredMessage: (await json(verifyExpired)).message,
		wrongPurposeStatus: verifyWrongPurpose.status,
		missingTokenStatus: verifyMissingToken.status,
	};

	const challengeForRecovery = (await json(await handle("/auth/login", loginBody))).data?.totpChallengeToken;
	const recoveryLogin = await handle(
		"/auth/totp/verify",
		body({ totpChallengeToken: challengeForRecovery, recoveryCode: codes[0] }),
	);
	const recoveryJson = await json(recoveryLogin);
	const challengeForRecoveryReplay = (await json(await handle("/auth/login", loginBody))).data?.totpChallengeToken;
	const recoveryReplay = await handle(
		"/auth/totp/verify",
		body({ totpChallengeToken: challengeForRecoveryReplay, recoveryCode: codes[0] }),
	);
	const challengeForRecoverySecond = (await json(await handle("/auth/login", loginBody))).data?.totpChallengeToken;
	const recoverySecond = await handle(
		"/auth/totp/verify",
		body({ totpChallengeToken: challengeForRecoverySecond, recoveryCode: codes[1] }),
	);
	const recoveryRow = await pool.query("SELECT jsonb_array_length(recovery_codes) AS n FROM users WHERE id = $1", [
		user.id,
	]);
	results.recovery = {
		loginStatus: recoveryLogin.status,
		loginData: recoveryJson.data,
		sessionCookie: (recoveryLogin.headers.get("set-cookie") || "").includes("dequel_session="),
		replayStatus: recoveryReplay.status,
		replayMessage: (await json(recoveryReplay)).message,
		secondCodeStatus: recoverySecond.status,
		remainingAfterBurn: Number(recoveryRow.rows[0].n),
	};

	const disableBad = await handleAsUser(user, "/auth/totp/disable", body({ code: wrongCode(secret) }));
	const disableRes = await handleAsUser(user, "/auth/totp/disable", body({ code: freshCode(secret) }));
	const disableRow = await pool.query(
		"SELECT totp_secret_encrypted, totp_enabled_at, recovery_codes, totp_last_used_step FROM users WHERE id = $1",
		[user.id],
	);
	const meAfter = await handle("/auth/me", { headers: { cookie: `dequel_session=${sessionToken}` } });
	results.disable = {
		badStatus: disableBad.status,
		badMessage: (await json(disableBad)).message,
		status: disableRes.status,
		data: (await json(disableRes)).data,
		cleared:
			disableRow.rows[0].totp_secret_encrypted === null &&
			disableRow.rows[0].totp_enabled_at === null &&
			(disableRow.rows[0].recovery_codes as string[]).length === 0 &&
			disableRow.rows[0].totp_last_used_step === null,
		meTotpEnabled: (await json(meAfter)).data?.totpEnabled,
	};

	const finalLogin = await handle("/auth/login", loginBody);
	const finalLoginJson = await json(finalLogin);
	results.finalLogin = {
		status: finalLogin.status,
		requiresTotp: finalLoginJson.data?.requiresTotp ?? false,
		sessionCookie: (finalLogin.headers.get("set-cookie") || "").includes("dequel_session="),
	};

	const enableNoCode = await handleAsUser(user, "/auth/totp/enable", body({}));
	const enableNoSetup = await handleAsUser(otherUser, "/auth/totp/enable", body({ code: "123456" }));
	const disableNotEnabled = await handleAsUser(otherUser, "/auth/totp/disable", body({ code: "123456" }));
	results.flowGuards = {
		enableNoCodeStatus: enableNoCode.status,
		enableNoSetupStatus: enableNoSetup.status,
		enableNoSetupMessage: (await json(enableNoSetup)).message,
		disableNotEnabledStatus: disableNotEnabled.status,
		disableNotEnabledMessage: (await json(disableNotEnabled)).message,
	};

	console.log(JSON.stringify(results));
	await cleanup();
} catch (err: any) {
	console.error(err?.stack ?? String(err));
	await cleanup();
	process.exit(1);
} finally {
	await pool.end();
}
