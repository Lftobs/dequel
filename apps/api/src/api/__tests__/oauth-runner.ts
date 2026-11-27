import { drizzle } from "drizzle-orm/node-postgres";
import { createRunnerDatabase } from "../../db/__tests__/runner-db";
import { setDbProvider } from "../../db/db-provider";
import * as schema from "../../db/schema";

const RUNNER_JWT_SECRET = "oauth-runner-jwt-secret";

const OIDC_AUTHORIZE = "http://idp.test/authorize";
const OIDC_TOKEN = "http://idp.test/token";
const OIDC_USERINFO = "http://idp.test/userinfo";

const { pool, drop } = await createRunnerDatabase();
const db = drizzle(pool, { schema });
setDbProvider(async () => db);

const githubState = {
	id: 9001,
	login: "octocat",
	name: "Octo Cat" as string | null,
	emails: [{ email: "octo@example.com", primary: true, verified: true }],
};

const oidcClaims = {
	sub: "oidc-sub-1",
	preferred_username: "oidcfirst",
	name: "Oidc First",
	email: "oidc@example.com",
};

const ghTokenCalls: Array<{ body: string; accept: string }> = [];
const ghUserCalls: Array<{ authorization: string; accept: string }> = [];
const oidcTokenCalls: Array<{ contentType: string; body: string }> = [];

const jsonResponse = (data: unknown, status = 200) =>
	new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
	const url = typeof input === "string" ? input : (input?.url ?? "");
	const headers = init?.headers ?? {};
	if (url === "https://github.com/login/oauth/access_token") {
		ghTokenCalls.push({ body: String(init?.body ?? ""), accept: headers["Accept"] ?? "" });
		return jsonResponse({ access_token: "gh-test-token", token_type: "bearer" });
	}
	if (url === "https://api.github.com/user") {
		ghUserCalls.push({ authorization: headers["Authorization"] ?? "", accept: headers["Accept"] ?? "" });
		return jsonResponse({ id: githubState.id, login: githubState.login, name: githubState.name, email: null });
	}
	if (url === "https://api.github.com/user/emails") {
		return jsonResponse(githubState.emails);
	}
	if (url === OIDC_TOKEN) {
		oidcTokenCalls.push({ contentType: headers["Content-Type"] ?? "", body: String(init?.body ?? "") });
		return jsonResponse({ access_token: "oidc-test-token", token_type: "Bearer" });
	}
	if (url === OIDC_USERINFO) {
		return jsonResponse(oidcClaims);
	}
	return originalFetch(input, init);
}) as typeof fetch;

const cleanup = async () => {
	await pool.query("DELETE FROM oauth_providers");
	await pool.query("DELETE FROM resource_access");
	await pool.query("DELETE FROM team_invitations");
	await pool.query("DELETE FROM team_members");
	await pool.query("DELETE FROM teams");
	await pool.query("DELETE FROM users");
};

const cookieStateCleared = (setCookie: string): boolean =>
	/oauth_state=;|oauth_state=/.test(setCookie) && /Max-Age=0|Expires=Thu, 01 Jan 1970/.test(setCookie);

try {
	const { initAuth } = await import("../../utils/auth");
	initAuth(RUNNER_JWT_SECRET);
	const { authRoutes } = await import("../auth/index");
	const { oauthProvidersRoutes } = await import("../oauth-providers/index");
	const { createLocalUser, findOrCreatePamUser } = await import("../../db/repo");
	const { setupTotpSecret, enableTotp } = await import("../../db/repo/totp");
	const { currentTotpStep, totpCodeForStep } = await import("../../utils/totp");
	const { decryptValue } = await import("../../utils/crypto");
	const { config } = await import("../../utils/config");

	await cleanup();

	const results: any = {};

	const handle = (path: string, init?: RequestInit) => authRoutes.handle(new Request(`http://localhost${path}`, init));
	const adminHandle = (actor: unknown, path: string, init?: RequestInit) => {
		const req = new Request(`http://localhost${path}`, init);
		(req as any).dequelUser = actor;
		return oauthProvidersRoutes.handle(req);
	};
	const json = (res: Response) => res.json() as Promise<any>;
	const body = (data: unknown) => ({
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(data),
	});
	const patchBody = (data: unknown) => ({
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(data),
	});
	const startFlow = async (providerId: string) => {
		const res = await handle(`/auth/oauth/${providerId}/start`);
		const setCookie = res.headers.get("set-cookie") ?? "";
		const location = res.headers.get("location") ?? "";
		const cookieValue = setCookie.match(/oauth_state=([^;]+)/)?.[1] ?? "";
		const state = new URL(location).searchParams.get("state") ?? "";
		return { res, setCookie, location, cookieValue, state };
	};
	const callback = (providerId: string, code: string, state: string, cookieValue: string) =>
		handle(`/auth/oauth/${providerId}/callback?code=${code}&state=${encodeURIComponent(state)}`, {
			headers: cookieValue ? { cookie: `oauth_state=${cookieValue}` } : {},
		});

	const root = await findOrCreatePamUser("OauthRoot");
	const member = await createLocalUser({ username: "oauthmember", password: "password123" });

	const ghPost = await adminHandle(
		root,
		"/oauth-providers",
		body({ type: "github", name: "GitHub", clientId: "gh-client-id", clientSecret: "gh-test-secret" }),
	);
	const gh = (await json(ghPost)).data;
	const ghRow = await pool.query(
		"SELECT client_secret_encrypted, client_secret_iv, client_secret_tag FROM oauth_providers WHERE id = $1",
		[gh.id],
	);
	results.providerCreate = {
		status: ghPost.status,
		hasClientSecret: gh?.hasClientSecret === true,
		secretLeaked: JSON.stringify(gh).includes("gh-test-secret"),
		encryptedAtRest: ghRow.rows[0].client_secret_encrypted !== "gh-test-secret",
		decrypts:
			decryptValue(
				ghRow.rows[0].client_secret_encrypted,
				ghRow.rows[0].client_secret_iv,
				ghRow.rows[0].client_secret_tag,
				config.envEncryptionKey,
			) === "gh-test-secret",
	};

	const ghPostAgain = await adminHandle(
		root,
		"/oauth-providers",
		body({ type: "github", name: "GitHub Again", clientId: "gh-client-id-2", clientSecret: "gh-secret-2" }),
	);
	const ghAgain = (await json(ghPostAgain)).data;
	results.githubUpsert = { sameId: ghAgain?.id === gh?.id, clientId: ghAgain?.clientId === "gh-client-id-2" };

	const oidcPost = await adminHandle(
		root,
		"/oauth-providers",
		body({
			type: "oidc",
			name: "Test IdP",
			clientId: "oidc-client-id",
			clientSecret: "oidc-secret",
			oidcConfig: {
				authorizationEndpoint: OIDC_AUTHORIZE,
				tokenEndpoint: OIDC_TOKEN,
				userinfoEndpoint: OIDC_USERINFO,
			},
		}),
	);
	const oidc = (await json(oidcPost)).data;

	const badType = await adminHandle(
		root,
		"/oauth-providers",
		body({ type: "saml", name: "Saml", clientId: "c", clientSecret: "s" }),
	);
	const missingSecret = await adminHandle(
		root,
		"/oauth-providers",
		body({ type: "oidc", name: "No Secret", clientId: "c" }),
	);
	const missingEndpoints = await adminHandle(
		root,
		"/oauth-providers",
		body({ type: "oidc", name: "No Endpoints", clientId: "c", clientSecret: "s" }),
	);
	const duplicateName = await adminHandle(
		root,
		"/oauth-providers",
		body({
			type: "oidc",
			name: "Test IdP",
			clientId: "c2",
			clientSecret: "s2",
			oidcConfig: { authorizationEndpoint: "a", tokenEndpoint: "b", userinfoEndpoint: "u" },
		}),
	);
	const memberList = await adminHandle(member, "/oauth-providers");
	results.providerGuards = {
		oidcStatus: oidcPost.status,
		oidcScopes: oidc?.oidcConfig?.scopes,
		badTypeStatus: badType.status,
		missingSecretStatus: missingSecret.status,
		missingEndpointsStatus: missingEndpoints.status,
		duplicateNameStatus: duplicateName.status,
		memberListStatus: memberList.status,
	};

	const secretBefore = await pool.query("SELECT client_secret_encrypted FROM oauth_providers WHERE id = $1", [oidc.id]);
	const patchNoSecret = await adminHandle(
		root,
		`/oauth-providers/${oidc.id}`,
		patchBody({ clientId: "oidc-client-id-2" }),
	);
	const secretAfterNoSecret = await pool.query(
		"SELECT client_secret_encrypted, client_secret_iv, client_secret_tag FROM oauth_providers WHERE id = $1",
		[oidc.id],
	);
	const patchNewSecret = await adminHandle(
		root,
		`/oauth-providers/${oidc.id}`,
		patchBody({ clientSecret: "oidc-secret-2" }),
	);
	const secretAfterNew = await pool.query(
		"SELECT client_secret_encrypted, client_secret_iv, client_secret_tag FROM oauth_providers WHERE id = $1",
		[oidc.id],
	);
	const patchUnknown = await adminHandle(root, "/oauth-providers/does-not-exist", patchBody({ name: "X" }));
	results.providerPatch = {
		noSecretKeeps: secretAfterNoSecret.rows[0].client_secret_encrypted === secretBefore.rows[0].client_secret_encrypted,
		noSecretUpdatesClientId: (await json(patchNoSecret)).data?.clientId === "oidc-client-id-2",
		newSecretDecrypts:
			decryptValue(
				secretAfterNew.rows[0].client_secret_encrypted,
				secretAfterNew.rows[0].client_secret_iv,
				secretAfterNew.rows[0].client_secret_tag,
				config.envEncryptionKey,
			) === "oidc-secret-2",
		newSecretChanged: secretAfterNew.rows[0].client_secret_encrypted !== secretBefore.rows[0].client_secret_encrypted,
		hasSecretFlag: (await json(patchNewSecret)).data?.hasClientSecret === true,
		unknownStatus: patchUnknown.status,
	};

	const publicList = await handle("/auth/oauth/providers");
	const publicJson = await json(publicList);
	results.publicProviders = {
		status: publicList.status,
		count: publicJson.data?.length,
		entries: publicJson.data ?? [],
		noSecrets: JSON.stringify(publicJson.data).includes("clientSecret") === false,
		noClientId: (publicJson.data ?? []).every((entry: any) => entry.clientId === undefined),
	};

	await adminHandle(root, `/oauth-providers/${oidc.id}`, patchBody({ enabled: false }));
	const disabledList = await json(await handle("/auth/oauth/providers"));
	results.disabledExcluded = {
		names: (disabledList.data ?? []).map((entry: any) => entry.name),
	};
	await adminHandle(root, `/oauth-providers/${oidc.id}`, patchBody({ enabled: true }));

	const start = await startFlow(gh.id);
	const startUrl = new URL(start.location);
	results.start = {
		status: start.res.status,
		authorizeUrl: `${startUrl.origin}${startUrl.pathname}`,
		clientId: startUrl.searchParams.get("client_id"),
		redirectUri: startUrl.searchParams.get("redirect_uri"),
		scope: startUrl.searchParams.get("scope"),
		stateBoundToCookie: decodeURIComponent(start.cookieValue) === `${gh.id}:${start.state}` && start.state.length >= 32,
		httpOnly: /HttpOnly/i.test(start.setCookie),
		maxAge: /Max-Age=600/.test(start.setCookie),
	};

	const firstCallback = await callback(gh.id, "gh-code-1", start.state, start.cookieValue);
	const firstCookie = firstCallback.headers.get("set-cookie") ?? "";
	const linkedRows = await pool.query(
		"SELECT id, username, display_name, email, auth_provider, instance_role, oauth_subject, disabled_at FROM users WHERE oauth_provider = $1",
		[gh.id],
	);
	const linked = linkedRows.rows[0];
	results.firstCallback = {
		status: firstCallback.status,
		location: firstCallback.headers.get("location"),
		sessionCookie: firstCookie.includes("dequel_session="),
		refreshCookie: firstCookie.includes("dequel_refresh="),
		stateCookieCleared: cookieStateCleared(firstCookie),
		user: {
			username: linked?.username,
			displayName: linked?.display_name,
			email: linked?.email,
			authProvider: linked?.auth_provider,
			instanceRole: linked?.instance_role,
			subject: linked?.oauth_subject,
		},
		ghExchange: {
			clientIdInBody: (ghTokenCalls[0]?.body ?? "").includes('"gh-client-id-2"'),
			secretInBody: (ghTokenCalls[0]?.body ?? "").includes('"gh-secret-2"'),
			accept: ghTokenCalls[0]?.accept,
		},
		ghUserHeaders: {
			authorization: ghUserCalls[0]?.authorization,
			accept: ghUserCalls[0]?.accept,
		},
		linkedCount: linkedRows.rowCount,
	};
	const firstUserId = linked?.id;

	const secondStart = await startFlow(gh.id);
	const secondCallback = await callback(gh.id, "gh-code-2", secondStart.state, secondStart.cookieValue);
	const relinked = await pool.query("SELECT count(*)::int AS n FROM users WHERE oauth_provider = $1", [gh.id]);
	results.secondCallback = {
		status: secondCallback.status,
		sessionCookie: (secondCallback.headers.get("set-cookie") ?? "").includes("dequel_session="),
		noDuplicate: relinked.rows[0].n === 1,
	};

	const mismatchStart = await startFlow(gh.id);
	const mismatched = await callback(gh.id, "gh-code-3", "tampered-state-value", mismatchStart.cookieValue);
	const missingCookie = await callback(gh.id, "gh-code-4", mismatchStart.state, "");
	const missingCode = await callback(gh.id, "", mismatchStart.state, mismatchStart.cookieValue);
	results.stateGuards = {
		mismatchLocation: mismatched.headers.get("location"),
		mismatchNoSession: !(mismatched.headers.get("set-cookie") ?? "").includes("dequel_session="),
		missingCookieLocation: missingCookie.headers.get("location"),
		missingCookieNoSession: !(missingCookie.headers.get("set-cookie") ?? "").includes("dequel_session="),
		missingCodeLocation: missingCode.headers.get("location"),
	};

	await createLocalUser({ username: "collisiondev", password: "password123" });
	githubState.id = 9002;
	githubState.login = "collisiondev";
	githubState.name = null;
	githubState.emails = [];
	const collisionStart = await startFlow(gh.id);
	const collisionCallback = await callback(gh.id, "gh-code-5", collisionStart.state, collisionStart.cookieValue);
	const collisionUser = await pool.query(
		"SELECT username, email, display_name FROM users WHERE oauth_provider = $1 AND username LIKE 'collisiondev%'",
		[gh.id],
	);
	results.usernameCollision = {
		derived: collisionUser.rows.map((row: any) => row.username),
		email: collisionUser.rows[0]?.email,
		displayName: collisionUser.rows[0]?.display_name,
		sessionCookie: (collisionCallback.headers.get("set-cookie") ?? "").includes("dequel_session="),
	};

	githubState.id = 9001;
	githubState.login = "octocat";
	githubState.name = "Octo Cat";
	githubState.emails = [{ email: "octo@example.com", primary: true, verified: true }];
	await pool.query("UPDATE users SET disabled_at = now() WHERE id = $1", [firstUserId]);
	const disabledStart = await startFlow(gh.id);
	const disabledCallback = await callback(gh.id, "gh-code-6", disabledStart.state, disabledStart.cookieValue);
	results.disabledUser = {
		location: disabledCallback.headers.get("location"),
		noSession: !(disabledCallback.headers.get("set-cookie") ?? "").includes("dequel_session="),
	};
	await pool.query("UPDATE users SET disabled_at = NULL WHERE id = $1", [firstUserId]);

	githubState.id = 9003;
	githubState.login = "totplogin";
	githubState.name = "Totp Login";
	githubState.emails = [{ email: "totplogin@example.com", primary: true, verified: true }];
	const totpStart = await startFlow(gh.id);
	const totpCallback = await callback(gh.id, "gh-code-7", totpStart.state, totpStart.cookieValue);
	const totpUserRow = await pool.query(
		"SELECT id, username FROM users WHERE oauth_provider = $1 AND username = 'totplogin'",
		[gh.id],
	);
	const totpUserId = totpUserRow.rows[0]?.id;
	const setup = await setupTotpSecret(totpUserId);
	const enableRes = await enableTotp(totpUserId, totpCodeForStep(setup.secret, currentTotpStep() + 1));
	results.totpEnrolled = {
		enabled: Array.isArray(enableRes) && enableRes.length === 10,
	};
	const totpStartTwo = await startFlow(gh.id);
	const totpCallbackTwo = await callback(gh.id, "gh-code-8", totpStartTwo.state, totpStartTwo.cookieValue);
	const totpRedirect = totpCallbackTwo.headers.get("location") ?? "";
	results.totpRedirect = {
		status: totpCallbackTwo.status,
		hasChallenge: totpRedirect.includes("/login?totpChallenge="),
		noSession: !(totpCallbackTwo.headers.get("set-cookie") ?? "").includes("dequel_session="),
	};

	const oidcStart = await startFlow(oidc.id);
	const oidcStartUrl = new URL(oidcStart.location);
	results.oidcStart = {
		authorizeUrl: `${oidcStartUrl.origin}${oidcStartUrl.pathname}`,
		clientId: oidcStartUrl.searchParams.get("client_id"),
		scope: oidcStartUrl.searchParams.get("scope"),
		responseType: oidcStartUrl.searchParams.get("response_type"),
		redirectUri: oidcStartUrl.searchParams.get("redirect_uri"),
	};
	const oidcCallback = await callback(oidc.id, "oidc-code-1", oidcStart.state, oidcStart.cookieValue);
	const oidcUser = await pool.query(
		"SELECT username, display_name, email, auth_provider, oauth_subject FROM users WHERE oauth_provider = $1",
		[oidc.id],
	);
	results.oidcCallback = {
		status: oidcCallback.status,
		location: oidcCallback.headers.get("location"),
		sessionCookie: (oidcCallback.headers.get("set-cookie") ?? "").includes("dequel_session="),
		user: oidcUser.rows[0] ?? null,
		exchange: {
			contentType: oidcTokenCalls[0]?.contentType,
			formBody: (oidcTokenCalls[0]?.body ?? "").includes("grant_type=authorization_code"),
			secretPosted: (oidcTokenCalls[0]?.body ?? "").includes("client_secret=oidc-secret-2"),
		},
	};

	const deleteRes = await adminHandle(root, `/oauth-providers/${oidc.id}`, { method: "DELETE" });
	const deleteAgain = await adminHandle(root, `/oauth-providers/${oidc.id}`, { method: "DELETE" });
	const afterDelete = await adminHandle(root, "/oauth-providers");
	results.providerDelete = {
		status: deleteRes.status,
		againStatus: deleteAgain.status,
		remaining: (await json(afterDelete)).data?.length,
	};

	console.log(JSON.stringify(results));
	await cleanup();
} catch (err: any) {
	console.error(err?.stack ?? String(err));
	await cleanup();
	await drop();
	process.exit(1);
} finally {
	await drop();
}
