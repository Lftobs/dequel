import type { Cookie } from "elysia";
import { Elysia } from "elysia";
import { findOrCreatePamUser, getUserById, getUserByUsername } from "../../db/repo";
import type { User } from "../../types";
import { generateRefreshToken, type JwtPayload, signAccessToken, storeRefreshToken } from "../../utils/auth";

export const SESSION_COOKIE_OPTS = {
	path: "/",
	httpOnly: true,
	sameSite: "lax" as const,
	maxAge: 900,
};

export const REFRESH_COOKIE_OPTS = {
	path: "/",
	httpOnly: true,
	sameSite: "strict" as const,
	maxAge: 7 * 24 * 60 * 60,
};

export interface SessionCookies {
	dequel_session: Cookie<string | undefined>;
	dequel_refresh: Cookie<string | undefined>;
}

export const secureContext = new Elysia({ name: "auth.secure" }).derive(({ request }) => {
	const proto = request.headers.get("x-forwarded-proto");
	return { isSecure: proto === "https" || request.url.startsWith("https://") };
});

export const issueSession = async (
	user: Pick<User, "id" | "username">,
	cookies: SessionCookies,
	isSecure: boolean,
): Promise<void> => {
	const accessToken = await signAccessToken(user.username, user.id);
	const refreshToken = generateRefreshToken();
	await storeRefreshToken(user.username, refreshToken);
	cookies.dequel_session.value = accessToken;
	cookies.dequel_session.set({ ...SESSION_COOKIE_OPTS, secure: isSecure });
	cookies.dequel_refresh.value = refreshToken;
	cookies.dequel_refresh.set({ ...REFRESH_COOKIE_OPTS, secure: isSecure });
};

export const resolveSessionUser = async (payload: Pick<JwtPayload, "sub" | "uid">): Promise<User | null> => {
	if (payload.uid) {
		const byId = await getUserById(payload.uid);
		if (byId) return byId;
	}
	const byName = await getUserByUsername(payload.sub);
	if (byName) return byName;
	if (!payload.sub.trim()) return null;
	return findOrCreatePamUser(payload.sub);
};

export const resolveUserByUsername = async (username: string): Promise<User | null> => {
	const existing = await getUserByUsername(username);
	return existing ?? (username.trim() ? findOrCreatePamUser(username) : null);
};
