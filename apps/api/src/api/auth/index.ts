import { Elysia } from "elysia";
import { getUserTotpState, listTeamsForUser } from "../../db/repo";
import { blacklistRefreshToken, validateRefreshToken, verifyAccessToken } from "../../utils/auth";
import { fail, ok } from "../response";
import { loginRoutes } from "./login";
import { oauthRoutes } from "./oauth";
import { registerRoutes } from "./register";
import { issueSession, resolveSessionUser, resolveUserByUsername, secureContext } from "./session";
import { totpRoutes } from "./totp";

export const authRoutes = new Elysia()
	.use(secureContext)
	.use(loginRoutes)
	.use(registerRoutes)
	.use(oauthRoutes)
	.use(totpRoutes)
	.post("/auth/logout", async ({ cookie: { dequel_session, dequel_refresh } }) => {
		const rt = dequel_refresh.value;
		if (rt) {
			try {
				await blacklistRefreshToken(rt);
			} catch {}
		}
		dequel_session.remove();
		dequel_refresh.remove();
		return ok(null, "Logged out");
	})
	.post("/auth/refresh", async ({ cookie: { dequel_session, dequel_refresh }, set, isSecure }) => {
		const rt = dequel_refresh.value;
		if (!rt) {
			set.status = 401;
			return fail("No refresh token");
		}
		const username = await validateRefreshToken(rt);
		if (!username) {
			set.status = 401;
			return fail("Invalid or expired refresh token");
		}
		const user = await resolveUserByUsername(username);
		if (!user) {
			set.status = 401;
			return fail("Invalid or expired refresh token");
		}
		await blacklistRefreshToken(rt);
		await issueSession(user, { dequel_session, dequel_refresh }, isSecure);
		return ok(
			{ username: user.username, userId: user.id, instanceRole: user.instanceRole, expiresIn: 900 },
			"Token refreshed",
		);
	})
	.get("/auth/me", async ({ cookie: { dequel_session, dequel_refresh }, isSecure }) => {
		const token = dequel_session.value;
		if (token) {
			const payload = await verifyAccessToken(token);
			if (payload) {
				const user = await resolveSessionUser(payload);
				if (user && !user.disabledAt) {
					const teams = await listTeamsForUser(user.id);
					const totp = await getUserTotpState(user.id);
					const current = Math.floor(Date.now() / 1000);
					return ok({
						authenticated: true,
						username: user.username,
						userId: user.id,
						instanceRole: user.instanceRole,
						teams,
						totpEnabled: totp.totpEnabled,
						expiresIn: Math.max(0, payload.exp - current),
					});
				}
				if (user?.disabledAt) {
					dequel_session.remove();
					dequel_refresh.remove();
				}
			}
		}
		const rt = dequel_refresh.value;
		if (rt) {
			const username = await validateRefreshToken(rt);
			if (username) {
				const user = await resolveUserByUsername(username);
				if (user && !user.disabledAt) {
					await blacklistRefreshToken(rt);
					await issueSession(user, { dequel_session, dequel_refresh }, isSecure);
					const teams = await listTeamsForUser(user.id);
					const totp = await getUserTotpState(user.id);
					return ok({
						authenticated: true,
						username: user.username,
						userId: user.id,
						instanceRole: user.instanceRole,
						teams,
						totpEnabled: totp.totpEnabled,
						expiresIn: 900,
					});
				}
			}
		}
		return ok({ authenticated: false });
	});
