import { Elysia } from "elysia";
import {
	countTeamMembers,
	getEnvironmentById,
	getProjectById,
	getTeamById,
	getUserById,
	grantAccess,
	listAccess,
	revokeAccess,
} from "../../db/repo";
import { guardEnvironmentAccess, guardProjectAccess, type AccessDenial } from "../../utils/access";
import { fail, ok } from "../response";

interface GrantInput {
	userId: string;
	role: string;
}

const GRANT_ROLES = new Set(["admin", "developer", "viewer"]);

const guardDenied = (guard: AccessDenial | null): boolean => guard !== null;

const parseGrants = (body: any): GrantInput[] | string => {
	if (!body || !Array.isArray(body.grants)) return "grants must be an array of {userId, role}";
	const seen = new Set<string>();
	const grants: GrantInput[] = [];
	for (const entry of body.grants) {
		const userId = typeof entry?.userId === "string" ? entry.userId.trim() : "";
		const role = typeof entry?.role === "string" ? entry.role.trim() : "";
		if (!userId) return "each grant needs a userId";
		if (!GRANT_ROLES.has(role)) return "grant role must be admin, developer, or viewer";
		if (seen.has(userId)) return `duplicate userId in grants: ${userId}`;
		seen.add(userId);
		grants.push({ userId, role });
	}
	return grants;
};

const findUnknownUser = async (grants: GrantInput[]): Promise<string | null> => {
	for (const grant of grants) {
		if (!(await getUserById(grant.userId))) return grant.userId;
	}
	return null;
};

const replaceAllAccess = async (resourceType: "project" | "environment", resourceId: string, grants: GrantInput[]) => {
	for (const existing of await listAccess(resourceType, resourceId)) {
		await revokeAccess(resourceType, resourceId, existing.userId);
	}
	const applied = [];
	for (const grant of grants) {
		applied.push(await grantAccess({ resourceType, resourceId, userId: grant.userId, role: grant.role as any }));
	}
	return applied;
};

export const projectAccessRoutes = new Elysia()
	.get("/projects/:id/access", async ({ params: { id }, request, set }) => {
		const guard = await guardProjectAccess(request, id, "admin");
		if (guardDenied(guard)) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const project = await getProjectById(id);
		if (!project) {
			set.status = 404;
			return fail("Project not found");
		}
		const team = project.teamId ? await getTeamById(project.teamId) : null;
		return ok({
			projectId: id,
			team: team ? { ...team, memberCount: await countTeamMembers(team.id) } : null,
			grants: await listAccess("project", id),
		});
	})
	.put("/projects/:id/access", async ({ params: { id }, body, request, set }: any) => {
		const guard = await guardProjectAccess(request, id, "admin");
		if (guardDenied(guard)) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!(await getProjectById(id))) {
			set.status = 404;
			return fail("Project not found");
		}
		const grants = parseGrants(body);
		if (typeof grants === "string") {
			set.status = 400;
			return fail(grants);
		}
		const unknownUserId = await findUnknownUser(grants);
		if (unknownUserId) {
			set.status = 400;
			return fail(`User not found: ${unknownUserId}`);
		}
		const applied = await replaceAllAccess("project", id, grants);
		return ok({ projectId: id, grants: applied }, "Access updated");
	})
	.get("/projects/:id/environments/:envId/access", async ({ params: { id, envId }, request, set }) => {
		const guard = await guardEnvironmentAccess(request, envId, "admin");
		if (guardDenied(guard)) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const environment = await getEnvironmentById(envId);
		if (!environment || environment.projectId !== id) {
			set.status = 404;
			return fail("Environment not found");
		}
		return ok({
			projectId: id,
			environmentId: envId,
			environmentName: environment.name,
			grants: await listAccess("environment", envId),
		});
	})
	.put("/projects/:id/environments/:envId/access", async ({ params: { id, envId }, body, request, set }: any) => {
		const guard = await guardEnvironmentAccess(request, envId, "admin");
		if (guardDenied(guard)) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const environment = await getEnvironmentById(envId);
		if (!environment || environment.projectId !== id) {
			set.status = 404;
			return fail("Environment not found");
		}
		const grants = parseGrants(body);
		if (typeof grants === "string") {
			set.status = 400;
			return fail(grants);
		}
		const unknownUserId = await findUnknownUser(grants);
		if (unknownUserId) {
			set.status = 400;
			return fail(`User not found: ${unknownUserId}`);
		}
		const applied = await replaceAllAccess("environment", envId, grants);
		return ok(
			{ projectId: id, environmentId: envId, environmentName: environment.name, grants: applied },
			"Access updated",
		);
	});
