import type { User } from "../../types";
import { getTeamById, getTeamMembership } from "../../db/repo";
import { isInstanceAdmin, requireSessionUser, type GuardedUser } from "../../utils/access";

export const requireTeamRead = async (request: Request, teamId: string): Promise<GuardedUser> => {
	const user = requireSessionUser(request);
	if ("status" in user) return user;
	if (isInstanceAdmin(user)) return user;
	if (!(await getTeamById(teamId))) return { status: 404, message: "Team not found" };
	if ((await getTeamMembership(teamId, user.id)) === null) return { status: 404, message: "Team not found" };
	return user;
};

export const requireTeamManage = async (request: Request, teamId: string): Promise<GuardedUser> => {
	const user = requireSessionUser(request);
	if ("status" in user) return user;
	if (isInstanceAdmin(user)) return user;
	if (!(await getTeamById(teamId))) return { status: 404, message: "Team not found" };
	if ((await getTeamMembership(teamId, user.id)) !== "owner") {
		return { status: 403, message: "Team owner access is required" };
	}
	return user;
};

export const canAssignTeam = async (user: User, teamId: string): Promise<boolean> => {
	if (isInstanceAdmin(user)) return true;
	const membership = await getTeamMembership(teamId, user.id);
	return membership === "owner" || membership === "admin";
};
