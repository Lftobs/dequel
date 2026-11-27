import { Elysia } from "elysia";
import {
	createInvitation,
	getInvitationById,
	listTeamInvitations,
	revokeInvitation,
	TeamValidationError,
} from "../../db/repo";
import { created, fail, ok } from "../response";
import { requireTeamManage, requireTeamRead } from "./guards";

export const teamInvitationsRoutes = new Elysia()
	.post("/teams/:id/invitations", async ({ params: { id }, body, request, set }: any) => {
		const guard = await requireTeamManage(request, id);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!body?.email) {
			set.status = 400;
			return fail("email is required");
		}
		try {
			const { invitation, rawToken } = await createInvitation(
				id,
				String(body.email),
				body.role ? String(body.role) : "member",
				guard.id,
			);
			set.status = 201;
			return created(
				{ invitationId: invitation.id, token: rawToken, expiresAt: invitation.expiresAt },
				"Invitation created",
			);
		} catch (error) {
			if (error instanceof TeamValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.get("/teams/:id/invitations", async ({ params: { id }, query, request, set }) => {
		const guard = await requireTeamRead(request, id);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		return ok(await listTeamInvitations(id, query?.all === "1"));
	})
	.delete("/invitations/:id", async ({ params: { id }, request, set }) => {
		const invitation = await getInvitationById(id);
		if (!invitation) {
			set.status = 404;
			return fail("Invitation not found");
		}
		const guard = await requireTeamManage(request, invitation.teamId);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		await revokeInvitation(id);
		return ok(null, "Invitation revoked");
	});
