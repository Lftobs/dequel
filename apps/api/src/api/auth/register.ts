import { Elysia } from "elysia";
import {
	acceptInvitation,
	addTeamMember,
	assertValidPassword,
	assertValidUsername,
	createLocalUser,
	getInvitationByToken,
	getUserByUsername,
	TeamValidationError,
	UserValidationError,
} from "../../db/repo";
import { fail, ok } from "../response";
import { issueSession, secureContext } from "./session";

export const registerRoutes = new Elysia()
	.use(secureContext)
	.post("/auth/register", async ({ body, cookie: { dequel_session, dequel_refresh }, set, isSecure }) => {
		const { invitationToken, username, password, displayName } = body as {
			invitationToken?: string;
			username?: string;
			password?: string;
			displayName?: string;
		};
		if (!invitationToken?.trim() || !username?.trim() || !password) {
			set.status = 400;
			return fail("Invitation token, username, and password are required");
		}
		const lookup = await getInvitationByToken(invitationToken.trim());
		if (lookup.status === "not_found") {
			set.status = 404;
			return fail("Invitation not found");
		}
		if (lookup.status === "expired") {
			set.status = 410;
			return fail("Invitation expired");
		}
		if (lookup.status === "used") {
			set.status = 410;
			return fail("Invitation already used");
		}
		const invitation = lookup.invitation;
		try {
			assertValidUsername(username);
			assertValidPassword(password);
		} catch (err) {
			if (err instanceof UserValidationError) {
				set.status = 400;
				return fail(err.message);
			}
			throw err;
		}
		if (await getUserByUsername(username)) {
			set.status = 400;
			return fail("Username already exists");
		}
		if (!(await acceptInvitation(invitation.id))) {
			set.status = 410;
			return fail("Invitation already used");
		}
		try {
			const user = await createLocalUser({ username, password, displayName });
			await addTeamMember(invitation.teamId, user.id, invitation.role);
			await issueSession(user, { dequel_session, dequel_refresh }, isSecure);
			return ok(
				{
					username: user.username,
					userId: user.id,
					instanceRole: user.instanceRole,
					teamId: invitation.teamId,
					teamRole: invitation.role,
					expiresIn: 900,
				},
				"Registered",
			);
		} catch (err) {
			if (err instanceof UserValidationError || err instanceof TeamValidationError) {
				set.status = 400;
				return fail(err.message);
			}
			throw err;
		}
	});
