import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/totp-runner.ts"], {
		cwd: `${import.meta.dir}/../../..`,
		timeout: 180000,
		env: {
			...process.env,
			TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://dequel:dequel@localhost:5433/dequel",
		},
	});

const parse = (stdout: string) => {
	const lines = stdout.trim().split("\n");
	return JSON.parse(lines[lines.length - 1]);
};

describe("totp two-factor auth", () => {
	it("login before enrollment issues a session and reports totpEnabled false", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.plainLogin.status).toBe(200);
		expect(r.plainLogin.data).toMatchObject({ username: "totpdev", instanceRole: "member", expiresIn: 900 });
		expect(typeof r.plainLogin.data.userId).toBe("string");
		expect(r.plainLogin.sessionCookie).toBe(true);
		expect(r.plainLogin.meTotpEnabled).toBe(false);
	}, 180000);

	it("setup stores an encrypted unconfirmed secret and rotation replaces it", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.setup.status).toBe(200);
		expect(r.setup.secretFormat).toBe(true);
		expect(r.setup.otpauthUri).toContain("otpauth://totp/");
		expect(r.setup.otpauthUri).toContain("issuer=Dequel");
		expect(r.setup.otpauthUri).toContain("totpdev");
		expect(r.setup.secretAtRest).toBe(true);
		expect(r.setup.secretDecrypts).toBe(true);
		expect(r.setup.unconfirmed).toBe(true);
		expect(r.setupRotated.replaced).toBe(true);
		expect(r.setupRotated.secretAtRest).toBe(true);
	}, 180000);

	it("enable verifies a live code and stores hashed recovery codes with the replay step", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.enableBad.status).toBe(401);
		expect(r.enableBad.message).toBe("Invalid verification code");
		expect(r.enableBad.stillUnconfirmed).toBe(true);
		expect(r.enable.status).toBe(200);
		expect(r.enable.recoveryCount).toBe(10);
		expect(r.enable.recoveryFormat).toBe(true);
		expect(r.enable.hashedAtRest).toBe(true);
		expect(r.enable.enabled).toBe(true);
		expect(typeof r.enable.lastUsedStep).toBe("number");
		expect(r.setupWhileEnabled.status).toBe(400);
		expect(r.meEnabled.totpEnabled).toBe(true);
	}, 180000);

	it("login of a totp user returns a challenge jwt instead of a session", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.challenge.status).toBe(200);
		expect(r.challenge.requiresTotp).toBe(true);
		expect(r.challenge.expiresIn).toBe(300);
		expect(r.challenge.tokenPresent).toBe(true);
		expect(r.challenge.noCookies).toBe(true);
		expect(r.challenge.purpose).toBe("totp");
		expect(r.challenge.uidMatches).toBe(true);
		expect(r.challenge.ttl).toBe(300);
	}, 180000);

	it("verify completes login with a valid code and rejects wrong or replayed codes", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.verifyBad.status).toBe(401);
		expect(r.verifyBad.message).toBe("Invalid verification code");
		expect(r.verifyGood.status).toBe(200);
		expect(r.verifyGood.data).toMatchObject({ username: "totpdev", instanceRole: "member", expiresIn: 900 });
		expect(typeof r.verifyGood.data.userId).toBe("string");
		expect(r.verifyGood.sessionCookie).toBe(true);
		expect(r.verifyGood.refreshCookie).toBe(true);
		expect(r.verifyReplay.status).toBe(401);
		expect(r.verifyReplay.message).toBe("Invalid verification code");
	}, 180000);

	it("expired, wrong-purpose, and missing challenge tokens are rejected", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.verifyChallengeGuards.expiredStatus).toBe(401);
		expect(r.verifyChallengeGuards.expiredMessage).toBe("Invalid or expired challenge token");
		expect(r.verifyChallengeGuards.wrongPurposeStatus).toBe(401);
		expect(r.verifyChallengeGuards.missingTokenStatus).toBe(400);
	}, 180000);

	it("recovery codes are single-use and a second code still works", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.recovery.loginStatus).toBe(200);
		expect(r.recovery.loginData).toMatchObject({ username: "totpdev", expiresIn: 900 });
		expect(r.recovery.sessionCookie).toBe(true);
		expect(r.recovery.replayStatus).toBe(401);
		expect(r.recovery.replayMessage).toBe("Invalid recovery code");
		expect(r.recovery.secondCodeStatus).toBe(200);
		expect(r.recovery.remainingAfterBurn).toBe(8);
	}, 180000);

	it("disable requires a valid code and clears the enrollment", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.disable.badStatus).toBe(401);
		expect(r.disable.badMessage).toBe("Invalid verification code");
		expect(r.disable.status).toBe(200);
		expect(r.disable.data).toEqual({ totpEnabled: false });
		expect(r.disable.cleared).toBe(true);
		expect(r.disable.meTotpEnabled).toBe(false);
		expect(r.finalLogin.status).toBe(200);
		expect(r.finalLogin.requiresTotp).toBe(false);
		expect(r.finalLogin.sessionCookie).toBe(true);
	}, 180000);

	it("flow misuse is rejected with clear errors", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.flowGuards.enableNoCodeStatus).toBe(400);
		expect(r.flowGuards.enableNoSetupStatus).toBe(400);
		expect(r.flowGuards.enableNoSetupMessage).toBe("No setup in progress. Start setup first.");
		expect(r.flowGuards.disableNotEnabledStatus).toBe(400);
		expect(r.flowGuards.disableNotEnabledMessage).toBe("Two-factor auth is not enabled");
	}, 180000);
});
