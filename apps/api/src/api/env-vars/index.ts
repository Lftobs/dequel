import { Elysia } from "elysia";
import {
	createEnvironmentVariable,
	deleteEnvironmentVariable,
	EnvironmentValidationError,
	getEnvironmentVariableById,
	getEnvironmentVariablePlaintext,
	listEnvironmentVariables,
	resolveRequestedEnvironmentId,
	updateEnvironmentVariable,
} from "../../db/repo";
import { guardEnvironmentAccess, guardProjectAccess } from "../../utils/access";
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

const guardVariableAccess = async (
	request: Request,
	variable: { projectId: string; environmentId: string | null },
	capability: "read" | "develop",
) =>
	variable.environmentId
		? guardEnvironmentAccess(request, variable.environmentId, capability, "Environment variable not found")
		: guardProjectAccess(request, variable.projectId, capability, "Environment variable not found");

export const envVarsRoutes = new Elysia()
	.get("/projects/:id/env-vars", async ({ params: { id }, query, request, set }: any) => {
		try {
			const scope = readScopeParams(query);
			const guard = scope.environmentId
				? await guardEnvironmentAccess(request, scope.environmentId, "read")
				: await guardProjectAccess(request, id, "read");
			if (guard) {
				set.status = guard.status;
				return fail(guard.message);
			}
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
	.post("/projects/:id/env-vars", async ({ params: { id }, body, request, set }: any) => {
		try {
			const requestedEnvironmentId =
				typeof body?.environmentId === "string" && body.environmentId.trim() ? String(body.environmentId).trim() : "";
			const guard = requestedEnvironmentId
				? await guardEnvironmentAccess(request, requestedEnvironmentId, "develop")
				: await guardProjectAccess(request, id, "develop");
			if (guard) {
				set.status = guard.status;
				return fail(guard.message);
			}
			if (!body?.key || body.value === undefined) {
				set.status = 400;
				return fail("key and value are required");
			}
			const environmentId = requestedEnvironmentId
				? await resolveRequestedEnvironmentId({
						projectId: id,
						environmentId: requestedEnvironmentId,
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
	.patch("/env-vars/:id", async ({ params: { id }, body, request, set }: any) => {
		try {
			const existing = await getEnvironmentVariableById(id);
			if (!existing) {
				set.status = 404;
				return fail("Environment variable not found");
			}
			const guard = await guardVariableAccess(request, existing, "develop");
			if (guard) {
				set.status = guard.status;
				return fail(guard.message);
			}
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
	.get("/env-vars/:id/reveal", async ({ params: { id }, request, set }) => {
		try {
			const existing = await getEnvironmentVariableById(id);
			if (!existing) {
				set.status = 404;
				return fail("Environment variable not found");
			}
			const guard = await guardVariableAccess(request, existing, "read");
			if (guard) {
				set.status = guard.status;
				return fail(guard.message);
			}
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
	.delete("/env-vars/:id", async ({ params: { id }, request, set }) => {
		try {
			const existing = await getEnvironmentVariableById(id);
			if (!existing) {
				set.status = 404;
				return fail("Environment variable not found");
			}
			const guard = await guardVariableAccess(request, existing, "develop");
			if (guard) {
				set.status = guard.status;
				return fail(guard.message);
			}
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
