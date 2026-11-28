import { Elysia } from "elysia";
import {
	createTask,
	deleteTask,
	getProjectById,
	getTaskById,
	listRuns,
	listTasks,
	TaskValidationError,
	updateTask,
} from "../../db/repo";
import { triggerTaskRun } from "../../scheduling/tasks";
import type { CreateTaskInput, TaskOverlap, UpdateTaskInput } from "../../types";
import { guardProjectAccess } from "../../utils/access";
import { created, fail, ok } from "../response";

const asOverlap = (value: unknown): TaskOverlap | undefined =>
	value === undefined || value === null ? undefined : (String(value) as TaskOverlap);

export const tasksRoutes = new Elysia()
	.get("/projects/:id/tasks", async ({ params: { id }, request, set }) => {
		const guard = await guardProjectAccess(request, id, "read");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!(await getProjectById(id))) {
			set.status = 404;
			return fail("Project not found");
		}
		return ok(await listTasks(id));
	})
	.post("/projects/:id/tasks", async ({ params: { id }, body, request, set }: any) => {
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
		if (!body?.command) {
			set.status = 400;
			return fail("command is required");
		}
		try {
			const input: CreateTaskInput = {
				name: String(body.name),
				command: String(body.command),
				cron: body.cron !== undefined ? String(body.cron) : undefined,
				environmentId: body.environmentId ? String(body.environmentId) : null,
				overlap: asOverlap(body.overlap),
				enabled: body.enabled !== undefined ? Boolean(body.enabled) : undefined,
				retentionRuns:
					body.retentionRuns !== undefined && body.retentionRuns !== null ? Number(body.retentionRuns) : undefined,
			};
			const task = await createTask(id, input);
			set.status = 201;
			return created(task);
		} catch (error) {
			if (error instanceof TaskValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.patch("/tasks/:id", async ({ params: { id }, body, request, set }: any) => {
		const task = await getTaskById(id);
		if (!task) {
			set.status = 404;
			return fail("Task not found");
		}
		const guard = await guardProjectAccess(request, task.projectId, "develop", "Task not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		try {
			const patch: UpdateTaskInput = {};
			if (body?.name !== undefined) patch.name = String(body.name);
			if (body?.command !== undefined) patch.command = String(body.command);
			if (body?.cron !== undefined) patch.cron = String(body.cron);
			if (body?.overlap !== undefined) patch.overlap = asOverlap(body.overlap);
			if (body?.enabled !== undefined) patch.enabled = Boolean(body.enabled);
			if (body?.retentionRuns !== undefined && body?.retentionRuns !== null)
				patch.retentionRuns = Number(body.retentionRuns);
			const updated = await updateTask(id, patch);
			if (!updated) {
				set.status = 404;
				return fail("Task not found");
			}
			return ok(updated);
		} catch (error) {
			if (error instanceof TaskValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.delete("/tasks/:id", async ({ params: { id }, request, set }) => {
		const task = await getTaskById(id);
		if (!task) {
			set.status = 404;
			return fail("Task not found");
		}
		const guard = await guardProjectAccess(request, task.projectId, "develop", "Task not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		await deleteTask(id);
		return ok(null, "Task deleted");
	})
	.post("/tasks/:id/run", async ({ params: { id }, request, set }) => {
		const task = await getTaskById(id);
		if (!task) {
			set.status = 404;
			return fail("Task not found");
		}
		const guard = await guardProjectAccess(request, task.projectId, "develop", "Task not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const outcome = await triggerTaskRun(task, "manual");
		if (outcome.skipped) {
			return ok(outcome, "Task run skipped");
		}
		set.status = 201;
		return created(outcome, "Task run started");
	})
	.get("/tasks/:id/runs", async ({ params: { id }, request, set }) => {
		const task = await getTaskById(id);
		if (!task) {
			set.status = 404;
			return fail("Task not found");
		}
		const guard = await guardProjectAccess(request, task.projectId, "read", "Task not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		return ok(await listRuns(id));
	});
