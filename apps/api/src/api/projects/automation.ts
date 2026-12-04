import { Elysia } from "elysia";
import {
	createDeployment,
	getProjectByDeployWebhookToken,
	getProjectById,
	getServerById,
	listProjectsByTag,
	regenerateDeployWebhookToken,
	resolveAccess,
	resolveRequestedEnvironmentId,
} from "../../db/repo";
import { guardProjectAccess, isInstanceAdmin, sessionUser } from "../../utils/access";
import { resolveDefaultServerId } from "../../utils/server-default";
import { auditRequest } from "../audit";
import { created, fail, ok } from "../response";

interface TriggerDeployOptions {
	branch?: string;
	environmentId?: string;
	environment?: string;
}

const readEnvironmentInput = (body: unknown): TriggerDeployOptions => {
	const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
	return {
		branch: typeof input.branch === "string" ? input.branch : undefined,
		environmentId: typeof input.environmentId === "string" ? input.environmentId.trim() || undefined : undefined,
		environment: typeof input.environment === "string" ? input.environment.trim() || undefined : undefined,
	};
};

const triggerProjectDeploy = async (projectId: string, opts: TriggerDeployOptions = {}) => {
	const project = await getProjectById(projectId);
	if (!project) throw new Error("Project not found");
	const serverId = await resolveDefaultServerId(project.serverId);
	const server = await getServerById(serverId);
	if (!server) throw new Error("Deployment server not found");
	const environmentId =
		(await resolveRequestedEnvironmentId({
			projectId,
			environmentId: opts.environmentId,
			environment: opts.environment,
		})) ?? undefined;
	if (project.sourceType === "image") {
		if (!project.imageRef) throw new Error("Project has no image reference");
		const deployment = await createDeployment({
			projectId,
			serverId,
			sourceType: "image",
			sourceRef: project.imageRef,
			branch: opts.branch ?? undefined,
			environmentId,
		});
		const { dispatchDeployment } = await import("../deployments");
		await dispatchDeployment(deployment, project, server);
		return deployment;
	}
	if (project.sourceType !== "git" || !project.repoUrl) {
		throw new Error("Tag deploys support Git and Docker image sources only");
	}
	const deployment = await createDeployment({
		projectId,
		serverId,
		sourceType: "git",
		sourceRef: project.repoUrl,
		branch: opts.branch ?? project.repoBranch ?? undefined,
		environmentId,
	});
	const { dispatchDeployment } = await import("../deployments");
	await dispatchDeployment(deployment, project, server);
	return deployment;
};

export const projectAutomationRoutes = new Elysia()
	.post("/projects/:id/webhook-token", async ({ params: { id }, request, set }) => {
		const guard = await guardProjectAccess(request, id, "develop");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const token = await regenerateDeployWebhookToken(id);
		if (!token) {
			set.status = 404;
			return fail("Project not found");
		}
		await auditRequest(request, {
			action: "project.webhook_token_regenerated",
			resourceType: "project",
			resourceId: id,
		});
		return ok({ token }, "Deploy webhook token regenerated");
	})
	.post("/projects/by-tag/:tag/deploy", async ({ params: { tag }, body, request, set }: any) => {
		const projects = await listProjectsByTag(String(tag).toLowerCase());
		if (projects.length === 0) {
			set.status = 404;
			return fail(`No projects tagged ${tag}`);
		}
		const opts = readEnvironmentInput(body);
		const actor = sessionUser(request);
		const enforcePerProject = !!actor && !isInstanceAdmin(actor);
		const deployments = [];
		const failures: { projectId: string; error: string }[] = [];
		for (const project of projects) {
			if (enforcePerProject && actor) {
				const access = await resolveAccess(actor.id, "project", project.id);
				if (!access.canRead) {
					failures.push({ projectId: project.id, error: "Project not found" });
					continue;
				}
				if (!access.canMutate) {
					failures.push({ projectId: project.id, error: "Developer access is required" });
					continue;
				}
			}
			try {
				deployments.push(await triggerProjectDeploy(project.id, opts));
			} catch (error) {
				failures.push({ projectId: project.id, error: error instanceof Error ? error.message : String(error) });
			}
		}
		await auditRequest(request, {
			action: "deployment.triggered_by_tag",
			resourceType: "project",
			details: { tag: String(tag).toLowerCase(), triggered: deployments.length, failed: failures.length },
		});
		return created({ deployments, failures }, `Triggered ${deployments.length} deployment(s)`);
	})
	.post("/webhooks/deploy/:token", async ({ params: { token }, body, request, set }) => {
		const project = await getProjectByDeployWebhookToken(token);
		if (!project) {
			set.status = 404;
			return fail("Unknown deploy webhook");
		}
		try {
			const deployment = await triggerProjectDeploy(project.id, readEnvironmentInput(body));
			await auditRequest(
				request,
				{
					action: "deployment.triggered",
					resourceType: "deployment",
					resourceId: deployment.id,
					details: { projectId: project.id, via: "webhook" },
				},
				{ type: "webhook", id: "deploy-webhook" },
			);
			return created({ deployment }, "Deployment triggered");
		} catch (error) {
			set.status = 400;
			return fail(error instanceof Error ? error.message : "Deployment failed to start");
		}
	});
