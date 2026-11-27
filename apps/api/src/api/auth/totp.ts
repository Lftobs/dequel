import { Elysia } from "elysia";
import {
	consumeRecoveryCode,
	consumeTotpCode,
	disableTotp,
	enableTotp,
	getUserById,
	setupTotpSecret,
	TotpError,
} from "../../db/repo";
import { sessionUser } from "../../utils/access";
import { verifyTotpChallenge } from "../../utils/auth";
import { fail, ok } from "../response";
import { issueSession, secureContext } from "./session";

export const totpRoutes = new Elysia()
	.use(secureContext)
	.post("/auth/totp/setup", async ({ request, set }) => {
		const user = sessionUser(request);
		if (!user) {
			set.status = 401;
			return fail("Authentication required");
		}
		try {
			const setup = await setupTotpSecret(user.id);
			return ok(setup, "Store the secret in your authenticator, then confirm with a code");
		} catch (err) {
			if (err instanceof TotpError) {
				set.status = err.status;
				return fail(err.message);
			}
			throw err;
		}
	})
	.post("/auth/totp/enable", async ({ request, body, set }) => {
		const user = sessionUser(request);
		if (!user) {
			set.status = 401;
			return fail("Authentication required");
		}
		const { code } = (body ?? {}) as { code?: string };
		if (!code?.trim()) {
			set.status = 400;
			return fail("Verification code required");
		}
		try {
			const recoveryCodes = await enableTotp(user.id, code.trim());
			return ok({ recoveryCodes }, "Two-factor auth enabled");
		} catch (err) {
			if (err instanceof TotpError) {
				set.status = err.status;
				return fail(err.message);
			}
			throw err;
		}
	})
	.post("/auth/totp/disable", async ({ request, body, set }) => {
		const user = sessionUser(request);
		if (!user) {
			set.status = 401;
			return fail("Authentication required");
		}
		const { code } = (body ?? {}) as { code?: string };
		if (!code?.trim()) {
			set.status = 400;
			return fail("Verification code required");
		}
		try {
			await disableTotp(user.id, code.trim());
			return ok({ totpEnabled: false }, "Two-factor auth disabled");
		} catch (err) {
			if (err instanceof TotpError) {
				set.status = err.status;
				return fail(err.message);
			}
			throw err;
		}
	})
	.post("/auth/totp/verify", async ({ body, cookie: { dequel_session, dequel_refresh }, set, isSecure }) => {
		const { totpChallengeToken, code, recoveryCode } = (body ?? {}) as {
			totpChallengeToken?: string;
			code?: string;
			recoveryCode?: string;
		};
		if (!totpChallengeToken || (!code?.trim() && !recoveryCode?.trim())) {
			set.status = 400;
			return fail("Challenge token and a verification code or recovery code are required");
		}
		const challenge = await verifyTotpChallenge(totpChallengeToken);
		if (!challenge) {
			set.status = 401;
			return fail("Invalid or expired challenge token");
		}
		const user = await getUserById(challenge.uid);
		if (!user || user.disabledAt) {
			set.status = 401;
			return fail("Invalid or expired challenge token");
		}
		const usingCode = Boolean(code?.trim());
		const verified = usingCode
			? await consumeTotpCode(user.id, code!.trim())
			: await consumeRecoveryCode(user.id, recoveryCode!.trim());
		if (!verified) {
			set.status = 401;
			return fail(usingCode ? "Invalid verification code" : "Invalid recovery code");
		}
		await issueSession(user, { dequel_session, dequel_refresh }, isSecure);
		return ok(
			{ username: user.username, userId: user.id, instanceRole: user.instanceRole, expiresIn: 900 },
			"Logged in",
		);
	});
