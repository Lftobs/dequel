import { randomBytes } from "node:crypto";
import { Elysia } from "elysia";
import {
	findOrCreateOauthUser,
	getEnabledProvidersPublic,
	getOauthProviderById,
	getOauthProviderCredentials,
	getUserTotpState,
} from "../../db/repo";
import { signTotpChallenge } from "../../utils/auth";
import { ok } from "../response";
import { buildAuthorizeUrl, exchangeCodeForToken, fetchProviderIdentity } from "./oauth-protocol";
import { issueSession, secureContext } from "./session";

const STATE_COOKIE = "oauth_state";
const STATE_COOKIE_MAX_AGE = 600;

const requestOrigin = (request: Request): string => {
	const proto = request.headers.get("x-forwarded-proto") || "http";
	const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "localhost";
	return `${proto}://${host}`;
};

const redirectTo = (set: { status?: number | string; headers: Record<string, string> }, url: string) => {
	set.status = 302;
	set.headers.Location = url;
};

export const oauthRoutes = new Elysia()
	.use(secureContext)
	.get("/auth/oauth/providers", async () => ok(await getEnabledProvidersPublic()))
	.get("/auth/oauth/:providerId/start", async ({ params: { providerId }, cookie, request, set, isSecure }: any) => {
		const origin = requestOrigin(request);
		const provider = await getOauthProviderById(providerId);
		if (!provider || !provider.enabled || (provider.type === "oidc" && !provider.oidcConfig)) {
			redirectTo(set, `${origin}/login?error=oauth_failed`);
			return;
		}
		const nonce = randomBytes(16).toString("hex");
		const redirectUri = `${origin}/api/auth/oauth/${provider.id}/callback`;
		cookie[STATE_COOKIE].value = `${provider.id}:${nonce}`;
		cookie[STATE_COOKIE].set({
			path: "/",
			httpOnly: true,
			sameSite: "lax",
			maxAge: STATE_COOKIE_MAX_AGE,
			secure: isSecure,
		});
		redirectTo(set, buildAuthorizeUrl(provider, redirectUri, nonce));
	})
	.get(
		"/auth/oauth/:providerId/callback",
		async ({ params: { providerId }, cookie, query, request, set, isSecure }: any) => {
			const origin = requestOrigin(request);
			const stateCookie = cookie[STATE_COOKIE];
			const cookieState = typeof stateCookie?.value === "string" ? stateCookie.value : "";
			if (stateCookie) stateCookie.remove();
			const state = typeof query?.state === "string" ? query.state : "";
			const code = typeof query?.code === "string" ? query.code : "";
			const failLogin = () => redirectTo(set, `${origin}/login?error=oauth_failed`);

			const provider = await getOauthProviderById(providerId);
			if (!provider || !provider.enabled || !code) return failLogin();
			if (!cookieState || cookieState !== `${providerId}:${state}`) return failLogin();

			try {
				const credentials = await getOauthProviderCredentials(provider.id);
				if (!credentials) throw new Error("Provider credentials are unavailable");
				const redirectUri = `${origin}/api/auth/oauth/${provider.id}/callback`;
				const accessToken = await exchangeCodeForToken(provider, credentials.clientSecret, code, redirectUri);
				const identity = await fetchProviderIdentity(provider, accessToken);
				const user = await findOrCreateOauthUser({
					provider: { id: provider.id, type: provider.type },
					subject: identity.subject,
					username: identity.username,
					displayName: identity.displayName,
					email: identity.email,
				});
				if (user.disabledAt) {
					console.error(`[OAuth] login refused for disabled user ${user.username}`);
					return failLogin();
				}
				const totp = await getUserTotpState(user.id);
				if (totp.totpEnabled) {
					const challenge = await signTotpChallenge(user.id);
					redirectTo(set, `${origin}/login?totpChallenge=${challenge}`);
					return;
				}
				await issueSession(
					user,
					{ dequel_session: cookie.dequel_session, dequel_refresh: cookie.dequel_refresh },
					isSecure,
				);
				redirectTo(set, `${origin}/`);
			} catch (err) {
				console.error("[OAuth] callback failed:", err instanceof Error ? err.message : err);
				return failLogin();
			}
		},
	);
