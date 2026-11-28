import { Elysia } from "elysia";
import {
	createLogDrain,
	deleteLogDrain,
	getLogDrainById,
	getProjectById,
	listLogDrainDeliveries,
	listLogDrains,
	LogDrainValidationError,
	updateLogDrain,
} from "../../db/repo";
import { testLogDrain } from "../../monitoring/log-drains";
import type { CreateLogDrainInput, UpdateLogDrainInput } from "../../types";
import { guardProjectAccess } from "../../utils/access";
import { created, fail, ok } from "../response";

const asExtraHeaders = (value: unknown): Record<string, string> | undefined => {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "object" || Array.isArray(value)) return undefined;
	return Object.fromEntries(Object.entries(value as Record<string, unknown>));
};

const asBatchSeconds = (value: unknown): number | undefined =>
	value === undefined || value === null ? undefined : Number(value);

export const logDrainsRoutes = new Elysia()
	.get("/projects/:id/log-drains", async ({ params: { id }, request, set }) => {
		const guard = await guardProjectAccess(request, id, "read");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!(await getProjectById(id))) {
			set.status = 404;
			return fail("Project not found");
		}
		return ok(await listLogDrains(id));
	})
	.post("/projects/:id/log-drains", async ({ params: { id }, body, request, set }: any) => {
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
		if (!body?.url) {
			set.status = 400;
			return fail("url is required");
		}
		try {
			const input: CreateLogDrainInput = {
				name: String(body.name),
				url: String(body.url),
				secret: body.secret !== undefined && body.secret !== null ? String(body.secret) : null,
				extraHeaders: asExtraHeaders(body.extraHeaders),
				environmentId: body.environmentId ? String(body.environmentId) : null,
				enabled: body.enabled !== undefined ? Boolean(body.enabled) : undefined,
				batchSeconds: asBatchSeconds(body.batchSeconds),
			};
			const drain = await createLogDrain(id, input);
			set.status = 201;
			return created(drain);
		} catch (error) {
			if (error instanceof LogDrainValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.patch("/log-drains/:id", async ({ params: { id }, body, request, set }: any) => {
		const drain = await getLogDrainById(id);
		if (!drain) {
			set.status = 404;
			return fail("Log drain not found");
		}
		const guard = await guardProjectAccess(request, drain.projectId, "develop", "Log drain not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		try {
			const patch: UpdateLogDrainInput = {};
			if (body?.name !== undefined) patch.name = String(body.name);
			if (body?.url !== undefined) patch.url = String(body.url);
			if (body?.secret !== undefined) patch.secret = body.secret === null ? null : String(body.secret);
			if (body?.enabled !== undefined) patch.enabled = Boolean(body.enabled);
			if (body?.batchSeconds !== undefined) patch.batchSeconds = asBatchSeconds(body.batchSeconds);
			if (body?.extraHeaders !== undefined) patch.extraHeaders = asExtraHeaders(body.extraHeaders);
			const updated = await updateLogDrain(id, patch);
			if (!updated) {
				set.status = 404;
				return fail("Log drain not found");
			}
			return ok(updated);
		} catch (error) {
			if (error instanceof LogDrainValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.delete("/log-drains/:id", async ({ params: { id }, request, set }) => {
		const drain = await getLogDrainById(id);
		if (!drain) {
			set.status = 404;
			return fail("Log drain not found");
		}
		const guard = await guardProjectAccess(request, drain.projectId, "develop", "Log drain not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		await deleteLogDrain(id);
		return ok(null, "Log drain deleted");
	})
	.post("/log-drains/:id/test", async ({ params: { id }, request, set }) => {
		const drain = await getLogDrainById(id);
		if (!drain) {
			set.status = 404;
			return fail("Log drain not found");
		}
		const guard = await guardProjectAccess(request, drain.projectId, "develop", "Log drain not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const result = await testLogDrain(drain);
		return ok(result, result.status === "delivered" ? "Test delivery sent" : "Test delivery failed");
	})
	.get("/log-drains/:id/deliveries", async ({ params: { id }, request, set }) => {
		const drain = await getLogDrainById(id);
		if (!drain) {
			set.status = 404;
			return fail("Log drain not found");
		}
		const guard = await guardProjectAccess(request, drain.projectId, "read", "Log drain not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		return ok(await listLogDrainDeliveries(id));
	});
