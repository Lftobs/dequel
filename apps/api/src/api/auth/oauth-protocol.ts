import type { OauthProvider } from "../../types";

const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_API_BASE = "https://api.github.com";
const DEFAULT_OIDC_SCOPES = "openid profile email";
const REQUEST_TIMEOUT_MS = 10_000;

export interface OauthIdentity {
	subject: string;
	username: string;
	displayName: string | null;
	email: string | null;
}

export const buildAuthorizeUrl = (provider: OauthProvider, redirectUri: string, state: string): string => {
	const params = new URLSearchParams({
		client_id: provider.clientId,
		redirect_uri: redirectUri,
		state,
	});
	if (provider.type === "github") {
		params.set("scope", "read:user user:email");
		return `${GITHUB_AUTHORIZE_URL}?${params.toString()}`;
	}
	params.set("scope", provider.oidcConfig?.scopes || DEFAULT_OIDC_SCOPES);
	params.set("response_type", "code");
	return `${provider.oidcConfig?.authorizationEndpoint ?? ""}?${params.toString()}`;
};

interface TokenErrorResponse {
	error?: string;
	error_description?: string;
}

const parseTokenFailure = (data: TokenErrorResponse | null, status: number, label: string): Error => {
	const detail = data?.error_description ?? data?.error ?? `status ${status}`;
	return new Error(`${label}: ${detail}`);
};

export const exchangeCodeForToken = async (
	provider: OauthProvider,
	clientSecret: string,
	code: string,
	redirectUri: string,
): Promise<string> => {
	if (provider.type === "github") {
		const res = await fetch(GITHUB_TOKEN_URL, {
			method: "POST",
			headers: { "Content-Type": "application/json", Accept: "application/json" },
			body: JSON.stringify({
				client_id: provider.clientId,
				client_secret: clientSecret,
				code,
				redirect_uri: redirectUri,
			}),
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
		const data = (await res.json().catch(() => null)) as ({ access_token?: string } & TokenErrorResponse) | null;
		if (!res.ok || !data?.access_token) throw parseTokenFailure(data, res.status, "GitHub token exchange failed");
		return data.access_token;
	}
	const tokenEndpoint = provider.oidcConfig?.tokenEndpoint;
	if (!tokenEndpoint) throw new Error("OIDC token endpoint is not configured");
	const body = new URLSearchParams({
		grant_type: "authorization_code",
		code,
		redirect_uri: redirectUri,
		client_id: provider.clientId,
		client_secret: clientSecret,
	});
	const res = await fetch(tokenEndpoint, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
		body: body.toString(),
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	const data = (await res.json().catch(() => null)) as ({ access_token?: string } & TokenErrorResponse) | null;
	if (!res.ok || !data?.access_token) throw parseTokenFailure(data, res.status, "OIDC token exchange failed");
	return data.access_token;
};

const githubHeaders = (accessToken: string) => ({
	Authorization: `Bearer ${accessToken}`,
	Accept: "application/vnd.github+json",
	"User-Agent": "dequel",
});

interface GithubProfile {
	id?: number;
	login?: string;
	name?: string | null;
	email?: string | null;
}

const fetchGithubIdentity = async (accessToken: string): Promise<OauthIdentity> => {
	const headers = githubHeaders(accessToken);
	const userRes = await fetch(`${GITHUB_API_BASE}/user`, {
		headers,
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	if (!userRes.ok) throw new Error(`GitHub user request failed with status ${userRes.status}`);
	const profile = (await userRes.json()) as GithubProfile;
	if (!profile.id || !profile.login) throw new Error("GitHub profile is missing id or login");
	let email = profile.email ?? null;
	const emailsRes = await fetch(`${GITHUB_API_BASE}/user/emails`, {
		headers,
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	if (emailsRes.ok) {
		const emails = (await emailsRes.json().catch(() => [])) as Array<{
			email: string;
			primary: boolean;
			verified: boolean;
		}>;
		const primary = emails.find((entry) => entry.primary && entry.verified) ?? emails.find((entry) => entry.primary);
		email = primary?.email ?? email;
	}
	return {
		subject: String(profile.id),
		username: profile.login,
		displayName: profile.name ?? null,
		email,
	};
};

const fetchOidcIdentity = async (provider: OauthProvider, accessToken: string): Promise<OauthIdentity> => {
	const userinfoEndpoint = provider.oidcConfig?.userinfoEndpoint;
	if (!userinfoEndpoint) throw new Error("OIDC userinfo endpoint is not configured");
	const res = await fetch(userinfoEndpoint, {
		headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	if (!res.ok) throw new Error(`OIDC userinfo request failed with status ${res.status}`);
	const claims = (await res.json().catch(() => null)) as Record<string, unknown> | null;
	const sub = typeof claims?.sub === "string" || typeof claims?.sub === "number" ? String(claims.sub) : "";
	if (!sub) throw new Error("OIDC userinfo response is missing the sub claim");
	const email = typeof claims?.email === "string" ? claims.email : null;
	const preferred =
		typeof claims?.preferred_username === "string" && claims.preferred_username.trim()
			? claims.preferred_username.trim()
			: "";
	const username = preferred || (email ? (email.split("@")[0] ?? sub) : sub);
	return {
		subject: sub,
		username,
		displayName: typeof claims?.name === "string" ? claims.name : null,
		email,
	};
};

export const fetchProviderIdentity = async (provider: OauthProvider, accessToken: string): Promise<OauthIdentity> =>
	provider.type === "github" ? fetchGithubIdentity(accessToken) : fetchOidcIdentity(provider, accessToken);
