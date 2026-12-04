import { Elysia } from "elysia";
import { findOrCreatePamUser, getUserTotpState, verifyLocalUser } from "../../db/repo";
import type { User } from "../../types";
import { TOTP_CHALLENGE_TTL_SECONDS, signTotpChallenge } from "../../utils/auth";
import { auditRequest } from "../audit";
import { fail, ok } from "../response";
import { issueSession, secureContext } from "./session";

const PAM_AUTH_URL = "http://pam-auth:4567";

const callPam = async (
	username: string,
	password: string,
): Promise<{ ok: boolean; username?: string; error?: string }> => {
	try {
		const res = await fetch(`${PAM_AUTH_URL}/auth`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ username, password }),
			signal: AbortSignal.timeout(5000),
		});
		const data = await res.json();
		return data;
	} catch (_err) {
		return { ok: false, error: "Auth service unavailable" };
	}
};

export const loginRoutes = new Elysia()
	.use(secureContext)
	.post("/auth/login", async ({ body, request, cookie: { dequl_session, dequl_refresh }, set, isSecure }) => {
		const { username, password, local } = body as {
			username?: string;
			password?: string;
			local?: boolean;
		};
		if (!username || !password) {
			set.status = 400;
			return fail("Username and password required");
		}
		let user: User | null = null;
		if (local) {
			user = await verifyLocalUser(username, password);
			if (!user) {
				set.status = 401;
				await auditRequest(
					request,
					{ action: "auth.login_failed", resourceType: "session", details: { username } },
					{ type: "user", id: username },
				);
				return fail("Authentication failed");
			}
		} else {
			const result = await callPam(username, password);
			if (!result.ok) {
				set.status = 401;
				await auditRequest(
					request,
					{ action: "auth.login_failed", resourceType: "session", details: { username } },
					{ type: "user", id: username },
				);
				return fail(result.error || "Authentication failed");
			}
			user = await findOrCreatePamUser(username);
		}
		if (user.disabledAt) {
			set.status = 403;
			return fail("Account disabled");
		}
		const totpState = await getUserTotpState(user.id);
		if (totpState.totpEnabled) {
			const totpChallengeToken = await signTotpChallenge(user.id);
			return ok(
				{ requiresTotp: true, totpChallengeToken, expiresIn: TOTP_CHALLENGE_TTL_SECONDS },
				"Two-factor verification required",
			);
		}
		await issueSession(user, { dequl_session, dequl_refresh }, isSecure);
		await auditRequest(
			request,
			{ action: "auth.login", resourceType: "session", details: { username } },
			{ type: "user", id: username },
		);
		return ok(
			{ username: user.username, userId: user.id, instanceRole: user.instanceRole, expiresIn: 900 },
			"Logged in",
		);
	});
