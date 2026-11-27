import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/oauth-runner.ts"], {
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

describe("oauth and oidc login", () => {
	it("provider CRUD encrypts the client secret at rest and never returns it", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.providerCreate.status).toBe(200);
		expect(r.providerCreate.hasClientSecret).toBe(true);
		expect(r.providerCreate.secretLeaked).toBe(false);
		expect(r.providerCreate.encryptedAtRest).toBe(true);
		expect(r.providerCreate.decrypts).toBe(true);
		expect(r.githubUpsert.sameId).toBe(true);
		expect(r.githubUpsert.clientId).toBe(true);
	}, 180000);

	it("provider creation is validated, admin-gated, and patch keeps a blank secret", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.providerGuards.oidcStatus).toBe(200);
		expect(r.providerGuards.oidcScopes).toBe("openid profile email");
		expect(r.providerGuards.badTypeStatus).toBe(400);
		expect(r.providerGuards.missingSecretStatus).toBe(400);
		expect(r.providerGuards.missingEndpointsStatus).toBe(400);
		expect(r.providerGuards.duplicateNameStatus).toBe(409);
		expect(r.providerGuards.memberListStatus).toBe(403);
		expect(r.providerPatch.noSecretKeeps).toBe(true);
		expect(r.providerPatch.noSecretUpdatesClientId).toBe(true);
		expect(r.providerPatch.newSecretChanged).toBe(true);
		expect(r.providerPatch.newSecretDecrypts).toBe(true);
		expect(r.providerPatch.hasSecretFlag).toBe(true);
		expect(r.providerPatch.unknownStatus).toBe(404);
		expect(r.providerDelete.status).toBe(200);
		expect(r.providerDelete.againStatus).toBe(404);
		expect(r.providerDelete.remaining).toBe(1);
	}, 180000);

	it("the public providers list hides secrets, client ids, and disabled providers", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.publicProviders.status).toBe(200);
		expect(r.publicProviders.count).toBe(2);
		expect(r.publicProviders.noSecrets).toBe(true);
		expect(r.publicProviders.noClientId).toBe(true);
		expect(r.publicProviders.entries[0]).toMatchObject({ type: "github", enabled: true });
		expect(Object.keys(r.publicProviders.entries[0]).sort()).toEqual(["enabled", "id", "name", "type"]);
		expect(r.disabledExcluded.names).toEqual(["GitHub Again"]);
	}, 180000);

	it("start redirects to the authorize URL with a cookie-bound state nonce", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.start.status).toBe(302);
		expect(r.start.authorizeUrl).toBe("https://github.com/login/oauth/authorize");
		expect(r.start.clientId).toBe("gh-client-id-2");
		expect(r.start.redirectUri.startsWith("http://localhost/api/auth/oauth/")).toBe(true);
		expect(r.start.redirectUri.endsWith("/callback")).toBe(true);
		expect(r.start.scope).toBe("read:user user:email");
		expect(r.start.stateBoundToCookie).toBe(true);
		expect(r.start.httpOnly).toBe(true);
		expect(r.start.maxAge).toBe(true);
	}, 180000);

	it("callback exchanges the code and find-or-creates the user with a session", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.firstCallback.status).toBe(302);
		expect(r.firstCallback.location).toBe("http://localhost/");
		expect(r.firstCallback.sessionCookie).toBe(true);
		expect(r.firstCallback.refreshCookie).toBe(true);
		expect(r.firstCallback.stateCookieCleared).toBe(true);
		expect(r.firstCallback.linkedCount).toBe(1);
		expect(r.firstCallback.user).toEqual({
			username: "octocat",
			displayName: "Octo Cat",
			email: "octo@example.com",
			authProvider: "github",
			instanceRole: "member",
			subject: "9001",
		});
		expect(r.firstCallback.ghExchange).toEqual({
			clientIdInBody: true,
			secretInBody: true,
			accept: "application/json",
		});
		expect(r.firstCallback.ghUserHeaders).toEqual({
			authorization: "Bearer gh-test-token",
			accept: "application/vnd.github+json",
		});
	}, 180000);

	it("a second callback reuses the linked user and bad state never issues a session", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.secondCallback.status).toBe(302);
		expect(r.secondCallback.sessionCookie).toBe(true);
		expect(r.secondCallback.noDuplicate).toBe(true);
		expect(r.stateGuards.mismatchLocation).toBe("http://localhost/login?error=oauth_failed");
		expect(r.stateGuards.mismatchNoSession).toBe(true);
		expect(r.stateGuards.missingCookieLocation).toBe("http://localhost/login?error=oauth_failed");
		expect(r.stateGuards.missingCookieNoSession).toBe(true);
		expect(r.stateGuards.missingCodeLocation).toBe("http://localhost/login?error=oauth_failed");
	}, 180000);

	it("a username collision gets a numeric suffix and disabled users never log in", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.usernameCollision.derived).toEqual(["collisiondev1"]);
		expect(r.usernameCollision.email).toBeNull();
		expect(r.usernameCollision.displayName).toBeNull();
		expect(r.usernameCollision.sessionCookie).toBe(true);
		expect(r.disabledUser.location).toBe("http://localhost/login?error=oauth_failed");
		expect(r.disabledUser.noSession).toBe(true);
	}, 180000);

	it("a totp-enabled oauth user is redirected to a challenge instead of a session", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.totpEnrolled.enabled).toBe(true);
		expect(r.totpRedirect.status).toBe(302);
		expect(r.totpRedirect.hasChallenge).toBe(true);
		expect(r.totpRedirect.noSession).toBe(true);
	}, 180000);

	it("oidc start uses the configured endpoints and callback posts the secret as form data", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.oidcStart.authorizeUrl).toBe("http://idp.test/authorize");
		expect(r.oidcStart.clientId).toBe("oidc-client-id-2");
		expect(r.oidcStart.scope).toBe("openid profile email");
		expect(r.oidcStart.responseType).toBe("code");
		expect(r.oidcStart.redirectUri.startsWith("http://localhost/api/auth/oauth/")).toBe(true);
		expect(r.oidcCallback.status).toBe(302);
		expect(r.oidcCallback.location).toBe("http://localhost/");
		expect(r.oidcCallback.sessionCookie).toBe(true);
		expect(r.oidcCallback.user).toEqual({
			username: "oidcfirst",
			display_name: "Oidc First",
			email: "oidc@example.com",
			auth_provider: "oidc",
			oauth_subject: "oidc-sub-1",
		});
		expect(r.oidcCallback.exchange).toEqual({
			contentType: "application/x-www-form-urlencoded",
			formBody: true,
			secretPosted: true,
		});
	}, 180000);
});
