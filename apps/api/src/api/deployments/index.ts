import { Elysia } from "elysia";
import {
	countDeployments,
	countDeploymentsForProjects,
	createDeployment,
	getDeploymentById,
	getLogs,
	getProjectById,
	getServerById,
	listDeployments,
	listDeploymentsForProjects,
	listReadableProjectIds,
} from "../../db/repo";
import { executorFor } from "../../executors/dispatch";
import { logBus } from "../../orchestrator/log-bus";
import { readRuntimeLogs, runtimeLogFollowerArgs } from "../../orchestrator/runtime-logs";
import { guardProjectAccess, isInstanceAdmin, sessionUser } from "../../utils/access";
import { terminateWithEscalation } from "../../utils/process-exec";
import { auditRequest } from "../audit";
import { created, fail, ok } from "../response";
import { createDeploymentHandler } from "./create";

export { dispatchDeployment } from "./dispatch";

export const deploymentsRoutes = new Elysia()
	.get("/deployments", async ({ query, request, set }: any) => {
		const offset = Number(query.offset) || 0;
		const limit = Math.min(Number(query.limit) || 50, 100);
		const projectId = (request as any).dequelProjectScopeOnly ? (request as any).dequelProjectScope : query.projectId;
		if ((request as any).dequelProjectScopeOnly && query.projectId && query.projectId !== projectId) {
			return ok({ items: [], total: 0, offset, limit });
		}
		const user = sessionUser(request);
		if (user && !isInstanceAdmin(user)) {
			if (projectId) {
				const guard = await guardProjectAccess(request, projectId, "read");
				if (guard) {
					set.status = guard.status;
					return fail(guard.message);
				}
			} else {
				const readable = await listReadableProjectIds(user.id);
				if (readable.size === 0) return ok({ items: [], total: 0, offset, limit });
				const ids = [...readable];
				const [items, total] = await Promise.all([
					listDeploymentsForProjects(ids, offset, limit),
					countDeploymentsForProjects(ids),
				]);
				return ok({ items, total, offset, limit });
			}
		}
		const [items, total] = await Promise.all([listDeployments(projectId, offset, limit), countDeployments(projectId)]);
		return ok({ items, total, offset, limit });
	})
	.get("/deployments/:id", async ({ params: { id }, request, set }) => {
		const deployment = await getDeploymentById(id);
		if (!deployment) {
			set.status = 404;
			return fail("Deployment not found");
		}
		const guard = await guardProjectAccess(request, deployment.projectId, "read", "Deployment not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		return ok(deployment);
	})
	.post("/deployments", createDeploymentHandler)
	.post("/deployments/:id/rollback", async ({ params: { id }, request, set }) => {
		const target = await getDeploymentById(id);
		if (!target) {
			set.status = 404;
			return fail("Deployment not found");
		}
		const guard = await guardProjectAccess(request, target.projectId, "develop", "Deployment not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!target.imageTag) {
			set.status = 400;
			return fail("Deployment has no built image to rollback to");
		}
		if (target.status === "running") {
			set.status = 400;
			return fail("Cannot rollback to the currently running deployment");
		}
		if (target.status === "pending" || target.status === "building" || target.status === "deploying") {
			set.status = 400;
			return fail("Cannot rollback to a deployment that is still in progress");
		}
		const project = target.projectId ? await getProjectById(target.projectId) : null;
		if (project?.buildType === "compose") {
			set.status = 400;
			return fail("Rollback is not supported for Docker Compose deployments");
		}
		try {
			const server = await getServerById(target.serverId ?? "local");
			if (!server) {
				set.status = 400;
				return fail("Deployment server does not exist");
			}
			const executor = executorFor(server.mode);
			await executor.rollback({ deployment: target, project, server });
			const updated = await getDeploymentById(id);
			return ok(updated);
		} catch (err: any) {
			set.status = 500;
			return fail(err.message || "Rollback failed");
		}
	})
	.post("/deployments/:id/redeploy", async ({ params: { id }, request, set }) => {
		const original = await getDeploymentById(id);
		if (!original) {
			set.status = 404;
			return fail("Deployment not found");
		}
		const guard = await guardProjectAccess(request, original.projectId, "develop", "Deployment not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (original.status === "pending" || original.status === "building" || original.status === "deploying") {
			set.status = 400;
			return fail("Cannot redeploy an in-progress deployment");
		}
		if (original.sourceType === "image") {
			set.status = 400;
			return fail(
				"Cannot redeploy an image-based (rollback) deployment — rollback to an earlier source deployment instead",
			);
		}
		const project = original.projectId ? await getProjectById(original.projectId) : null;
		const server = await getServerById(original.serverId ?? "local");
		if (!server) {
			set.status = 400;
			return fail("Selected deployment server does not exist");
		}
		let sourceRef = original.sourceRef;
		if (original.sourceType === "upload" && project?.buildType === "compose") {
			const { ensureValidComposeArchive } = await import("../projects/compose");
			sourceRef = await ensureValidComposeArchive(project, original.sourceRef);
		}
		const deployment = await createDeployment({
			projectId: original.projectId || undefined,
			serverId: original.serverId,
			sourceType: original.sourceType,
			sourceRef,
			branch: original.branch || project?.repoBranch || undefined,
			environmentId: original.environmentId ?? undefined,
		});
		const { dispatchDeployment } = await import("./dispatch");
		await dispatchDeployment(deployment, project, server);
		await auditRequest(request, {
			action: "deployment.redeployed",
			resourceType: "deployment",
			resourceId: deployment.id,
			details: { ofDeployment: id, sourceType: original.sourceType },
		});
		return created(deployment);
	})
	.post("/deployments/:id/cancel", async ({ params: { id }, request, set }) => {
		const deployment = await getDeploymentById(id);
		if (!deployment) {
			set.status = 404;
			return fail("Deployment not found");
		}
		const guard = await guardProjectAccess(request, deployment.projectId, "develop", "Deployment not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (deployment.status !== "pending" && deployment.status !== "building") {
			set.status = 400;
			return fail("Only pending or building deployments can be cancelled");
		}
		const server = await getServerById(deployment.serverId ?? "local");
		if (!server) {
			set.status = 400;
			return fail("Deployment server does not exist");
		}
		const executor = executorFor(server.mode);
		await executor.cancel({ deployment, server });
		await auditRequest(request, {
			action: "deployment.cancelled",
			resourceType: "deployment",
			resourceId: id,
		});
		return ok(null, "Deployment cancelled");
	})
	.delete("/deployments/:id", async ({ params: { id }, request, set }) => {
		const deployment = await getDeploymentById(id);
		if (!deployment) {
			set.status = 404;
			return fail("Deployment not found");
		}
		const guard = await guardProjectAccess(request, deployment.projectId, "develop", "Deployment not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (deployment.status === "running") {
			set.status = 400;
			return fail("Cannot delete a running deployment — stop it first");
		}
		const project = deployment.projectId ? await getProjectById(deployment.projectId) : null;
		const server = await getServerById(deployment.serverId ?? "local");
		if (!server) {
			set.status = 400;
			return fail("Deployment server does not exist");
		}
		const executor = executorFor(server.mode);
		await executor.destroy({ deployment, project, server });
		return ok(null, "Deployment deleted");
	})
	.get("/deployments/:id/logs", async ({ params: { id }, request, set }) => {
		const deployment = await getDeploymentById(id);
		if (!deployment) {
			set.status = 404;
			return fail("Deployment not found");
		}
		const guard = await guardProjectAccess(request, deployment.projectId, "read", "Deployment not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		return ok(await getLogs(id));
	})
	.get("/deployments/:id/logs/stream", async ({ params: { id }, request, set }) => {
		const deployment = await getDeploymentById(id);
		if (!deployment) {
			set.status = 404;
			return fail("Deployment not found");
		}
		const guard = await guardProjectAccess(request, deployment.projectId, "read", "Deployment not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const encoder = new TextEncoder();
		let unsubscribe = () => undefined;
		let heartbeat: ReturnType<typeof setInterval> | null = null;
		let closed = false;
		const stop = () => {
			if (closed) return;
			closed = true;
			unsubscribe();
			if (heartbeat) clearInterval(heartbeat);
		};
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				const send = (eventName: string, payload: unknown) => {
					if (closed) return;
					controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`));
				};
				send("ready", { deploymentId: id });
				unsubscribe = logBus.subscribe(id, (event) => send("log", event));
				heartbeat = setInterval(
					() =>
						send("heartbeat", {
							at: new Date().toISOString(),
						}),
					15000,
				);
			},
			cancel: stop,
		});
		request.signal.addEventListener("abort", stop, {
			once: true,
		});
		set.headers["content-type"] = "text/event-stream";
		return new Response(stream, {
			headers: {
				"Content-Type": "text/event-stream",
				"Cache-Control": "no-cache",
				Connection: "keep-alive",
			},
		});
	})
	.get("/deployments/:id/runtime-logs", async ({ params: { id }, request, set }) => {
		const deployment = await getDeploymentById(id);
		if (!deployment) {
			set.status = 404;
			return fail("Deployment not found");
		}
		const guard = await guardProjectAccess(request, deployment.projectId, "read", "Deployment not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		try {
			return ok(await readRuntimeLogs(deployment));
		} catch {
			return ok([]);
		}
	})
	.get("/deployments/:id/runtime-logs/stream", async ({ params: { id }, request, set }) => {
		const deployment = await getDeploymentById(id);
		if (!deployment) {
			set.status = 404;
			return fail("Deployment not found");
		}
		const guard = await guardProjectAccess(request, deployment.projectId, "read", "Deployment not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const encoder = new TextEncoder();
		let closed = false;
		let childProcess: import("node:child_process").ChildProcess | null = null;
		const stop = () => {
			if (closed) return;
			closed = true;
			if (childProcess && !childProcess.killed) {
				terminateWithEscalation(childProcess, 2000);
			}
		};
		request.signal.addEventListener("abort", stop, {
			once: true,
		});
		const stream = new ReadableStream<Uint8Array>({
			async start(controller) {
				const send = (eventName: string, payload: unknown) => {
					if (closed) return;
					controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`));
				};
				const { spawn } = await import("node:child_process");
				const child = spawn("docker", await runtimeLogFollowerArgs(deployment), {
					stdio: ["ignore", "pipe", "pipe"],
				});
				childProcess = child;
				if (closed) {
					terminateWithEscalation(child, 2000);
					try {
						controller.close();
					} catch {}
					return;
				}
				child.on("error", (err) => {
					send("log", {
						sequence: 0,
						message: `docker logs failed: ${err.message}`,
						timestamp: new Date().toISOString(),
						stage: "runtime",
					});
					send("close", { reason: "spawn failed" });
					stop();
				});
				let seq = 0;
				child.stdout.on("data", (chunk: Buffer) => {
					if (closed) return;
					const lines = chunk.toString().split("\n").filter(Boolean);
					for (const line of lines) {
						seq++;
						send("log", {
							sequence: seq,
							message: line,
							timestamp: new Date().toISOString(),
							stage: "runtime",
						});
					}
				});
				child.stderr.on("data", (chunk: Buffer) => {
					if (closed) return;
					const lines = chunk.toString().split("\n").filter(Boolean);
					for (const line of lines) {
						seq++;
						send("log", {
							sequence: seq,
							message: line,
							timestamp: new Date().toISOString(),
							stage: "runtime",
						});
					}
				});
				child.on("close", () => {
					send("close", { reason: "container stopped" });
					try {
						controller.close();
					} catch {}
				});
				child.on("error", () => {
					stop();
					try {
						controller.close();
					} catch {}
				});
			},
			cancel: stop,
		});
		set.headers["content-type"] = "text/event-stream";
		return new Response(stream, {
			headers: {
				"Content-Type": "text/event-stream",
				"Cache-Control": "no-cache",
				Connection: "keep-alive",
			},
		});
	});
