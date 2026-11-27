import { Elysia } from "elysia";
import {
	countProjectsOwnedByTeam,
	countTeamMembers,
	createTeam,
	deleteTeam,
	getTeamById,
	getTeamMembership,
	listTeamsWithMembership,
	TeamValidationError,
	updateTeam,
	type TeamWithMembership,
} from "../../db/repo";
import { isInstanceAdmin, requireInstanceAdminUser, requireSessionUser, type GuardedUser } from "../../utils/access";
import { created, fail, ok } from "../response";
import { requireTeamManage, requireTeamRead } from "./guards";

const guardFailure = (guard: GuardedUser) => "status" in guard;

const teamDetail = async (teamId: string, callerId: string): Promise<TeamWithMembership | null> => {
	const team = await getTeamById(teamId);
	if (!team) return null;
	return {
		...team,
		memberCount: await countTeamMembers(teamId),
		callerRole: await getTeamMembership(teamId, callerId),
	};
};

export const teamsRoutes = new Elysia()
	.get("/teams", async ({ request, set }) => {
		const user = requireSessionUser(request);
		if (guardFailure(user)) {
			set.status = user.status;
			return fail(user.message);
		}
		const teams = await listTeamsWithMembership(user.id);
		if (isInstanceAdmin(user)) return ok(teams);
		return ok(teams.filter((team) => team.callerRole !== null));
	})
	.post("/teams", async ({ body, request, set }: any) => {
		const guard = requireInstanceAdminUser(request);
		if (guardFailure(guard)) {
			set.status = guard.status;
			return fail(guard.message);
		}
		try {
			const team = await createTeam({ name: body?.name, slug: body?.slug });
			set.status = 201;
			return created(await teamDetail(team.id, guard.id), "Team created");
		} catch (error) {
			if (error instanceof TeamValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.get("/teams/:id", async ({ params: { id }, request, set }) => {
		const guard = await requireTeamRead(request, id);
		if (guardFailure(guard)) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const team = await teamDetail(id, guard.id);
		if (!team) {
			set.status = 404;
			return fail("Team not found");
		}
		return ok(team);
	})
	.patch("/teams/:id", async ({ params: { id }, body, request, set }: any) => {
		const guard = await requireTeamManage(request, id);
		if (guardFailure(guard)) {
			set.status = guard.status;
			return fail(guard.message);
		}
		try {
			const updated = await updateTeam(id, { name: body?.name, slug: body?.slug });
			if (!updated) {
				set.status = 404;
				return fail("Team not found");
			}
			return ok(await teamDetail(id, guard.id));
		} catch (error) {
			if (error instanceof TeamValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.delete("/teams/:id", async ({ params: { id }, request, set }) => {
		const guard = await requireTeamManage(request, id);
		if (guardFailure(guard)) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!(await getTeamById(id))) {
			set.status = 404;
			return fail("Team not found");
		}
		const projectCount = await countProjectsOwnedByTeam(id);
		if (projectCount > 0) {
			set.status = 400;
			return fail(
				`Team still owns ${projectCount} project${projectCount === 1 ? "" : "s"}; reassign them to another team or clear their team before deleting this team`,
			);
		}
		await deleteTeam(id);
		return ok(null, "Team deleted");
	});
