import { Elysia } from "elysia";
import {
	LastTeamOwnerError,
	listTeamMembers,
	removeTeamMember,
	TeamValidationError,
	updateTeamMemberRole,
} from "../../db/repo";
import { fail, ok } from "../response";
import { requireTeamManage, requireTeamRead } from "./guards";

export const teamMembersRoutes = new Elysia()
	.get("/teams/:id/members", async ({ params: { id }, request, set }) => {
		const guard = await requireTeamRead(request, id);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		return ok(await listTeamMembers(id));
	})
	.patch("/teams/:id/members/:userId", async ({ params: { id, userId }, body, request, set }: any) => {
		const guard = await requireTeamManage(request, id);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!body?.role) {
			set.status = 400;
			return fail("role is required");
		}
		try {
			const member = await updateTeamMemberRole(id, userId, String(body.role));
			if (!member) {
				set.status = 404;
				return fail("Member not found");
			}
			return ok(member);
		} catch (error) {
			if (error instanceof LastTeamOwnerError || error instanceof TeamValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.delete("/teams/:id/members/:userId", async ({ params: { id, userId }, request, set }) => {
		const guard = await requireTeamManage(request, id);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		try {
			const removed = await removeTeamMember(id, userId);
			if (!removed) {
				set.status = 404;
				return fail("Member not found");
			}
			return ok(null, "Member removed");
		} catch (error) {
			if (error instanceof LastTeamOwnerError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	});
