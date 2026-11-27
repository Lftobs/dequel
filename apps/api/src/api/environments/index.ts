import { Elysia } from "elysia";
import {
	createEnvironment,
	deleteEnvironment,
	EnvironmentValidationError,
	getEnvironmentById,
	getProjectById,
	listEnvironmentsByProject,
	ProductionEnvironmentError,
	updateEnvironment,
} from "../../db/repo";
import { guardEnvironmentAccess, guardProjectAccess } from "../../utils/access";
import { created, fail, ok } from "../response";

export const environmentsRoutes = new Elysia()
	.get("/projects/:id/environments", async ({ params: { id }, request, set }) => {
		const guard = await guardProjectAccess(request, id, "read");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!(await getProjectById(id))) {
			set.status = 404;
			return fail("Project not found");
		}
		return ok(await listEnvironmentsByProject(id));
	})
	.post("/projects/:id/environments", async ({ params: { id }, body, request, set }: any) => {
		const guard = await guardProjectAccess(request, id, "develop");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!(await getProjectById(id))) {
			set.status = 404;
			return fail("Project not found");
		}
		if (!body?.name) {
			set.status = 400;
			return fail("name is required");
		}
		try {
			set.status = 201;
			return created(
				await createEnvironment(id, {
					name: String(body.name),
					slug: body.slug ? String(body.slug) : undefined,
					branch: body.branch ? String(body.branch) : undefined,
				}),
			);
		} catch (error) {
			if (error instanceof EnvironmentValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.patch("/environments/:id", async ({ params: { id }, body, request, set }: any) => {
		const guard = await guardEnvironmentAccess(request, id, "develop");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		try {
			const environment = await updateEnvironment(id, {
				name: body?.name !== undefined ? String(body.name) : undefined,
				branch: body?.branch !== undefined ? (body.branch ? String(body.branch) : null) : undefined,
			});
			if (!environment) {
				set.status = 404;
				return fail("Environment not found");
			}
			return ok(environment);
		} catch (error) {
			if (error instanceof EnvironmentValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.delete("/environments/:id", async ({ params: { id }, request, set }) => {
		const guard = await guardEnvironmentAccess(request, id, "admin");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!(await getEnvironmentById(id))) {
			set.status = 404;
			return fail("Environment not found");
		}
		try {
			await deleteEnvironment(id);
			return ok(null, "Environment deleted");
		} catch (error) {
			if (error instanceof ProductionEnvironmentError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	});
