import { Elysia } from "elysia";
import {
	createEnvironmentVariable,
	deleteEnvironmentVariable,
	EnvironmentValidationError,
	getEnvironmentVariablePlaintext,
	listEnvironmentVariables,
	resolveRequestedEnvironmentId,
	updateEnvironmentVariable,
} from "../../db/repo";
import { created, fail, ok } from "../response";

const handleError = (e: unknown, set: any) => {
	console.error("Env var error:", e);
	set.status = 500;
	return fail("Internal server error");
};

const readScopeParams = (query: unknown) => {
	const input = (typeof query === "object" && query !== null ? query : {}) as Record<string, unknown>;
	return {
		environmentId: typeof input.environmentId === "string" ? input.environmentId.trim() : "",
		environment: typeof input.environment === "string" ? input.environment.trim() : "",
	};
};

export const envVarsRoutes = new Elysia()
	.get("/projects/:id/env-vars", async ({ params: { id }, query, set }: any) => {
		try {
			const scope = readScopeParams(query);
			const environmentId = scope.environmentId
				? await resolveRequestedEnvironmentId({ projectId: id, environmentId: scope.environmentId })
				: scope.environment
					? await resolveRequestedEnvironmentId({ projectId: id, environment: scope.environment })
					: undefined;
			return ok(await listEnvironmentVariables(id, environmentId));
		} catch (e) {
			if (e instanceof EnvironmentValidationError) {
				set.status = 400;
				return fail(e.message);
			}
			return handleError(e, set);
		}
	})
	.post("/projects/:id/env-vars", async ({ params: { id }, body, set }: any) => {
		try {
			if (!body?.key || body.value === undefined) {
				set.status = 400;
				return fail("key and value are required");
			}
			const environmentId = body.environmentId?.trim()
				? await resolveRequestedEnvironmentId({
						projectId: id,
						environmentId: String(body.environmentId).trim(),
					})
				: undefined;
			return created(
				await createEnvironmentVariable({
					projectId: id,
					key: body.key,
					value: body.value,
					environment: body.environment,
					environmentId,
					scope: body.scope,
				}),
			);
		} catch (e) {
			if (e instanceof EnvironmentValidationError) {
				set.status = 400;
				return fail(e.message);
			}
			return handleError(e, set);
		}
	})
	.patch("/env-vars/:id", async ({ params: { id }, body, set }: any) => {
		try {
			if (body.value === undefined) {
				set.status = 400;
				return fail("value is required");
			}
			const ev = await updateEnvironmentVariable(id, body.value, body.scope);
			if (!ev) {
				set.status = 404;
				return fail("Environment variable not found");
			}
			return ok(ev);
		} catch (e) {
			return handleError(e, set);
		}
	})
	.get("/env-vars/:id/reveal", async ({ params: { id }, set }) => {
		try {
			const value = await getEnvironmentVariablePlaintext(id);
			if (value === null) {
				set.status = 404;
				return fail("Environment variable not found");
			}
			return ok({ value });
		} catch (e) {
			return handleError(e, set);
		}
	})
	.delete("/env-vars/:id", async ({ params: { id }, set }) => {
		try {
			const deleted = await deleteEnvironmentVariable(id);
			if (!deleted) {
				set.status = 404;
				return fail("Environment variable not found");
			}
			return ok(null, "Environment variable deleted");
		} catch (e) {
			return handleError(e, set);
		}
	});
