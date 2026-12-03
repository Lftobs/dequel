import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { Elysia } from "elysia";
import {
	captureProjectGithubToken,
	createProject,
	deleteProjectCascade,
	getProjectById,
	getServerById,
	getTeamById,
	listEnvironmentsByProject,
	listProjects,
	listReadableProjectIds,
	updateProject,
} from "../../db/repo";
import { destroyComposeStack } from "../../orchestrator/compose";
import { failoverProject } from "../../orchestrator/failover";
import { cleanupProjectContainers } from "../../orchestrator/project-cleanup";
import { reloadCaddy } from "../../orchestrator/runtime";
import { guardProjectAccess, isInstanceAdmin, sessionUser } from "../../utils/access";
import { config } from "../../utils/config";
import { dockerRunTry, ensureContainerRemoved, ensureVolumeRemoved } from "../../utils/docker-run";
import { removeFromCaddyRoute } from "../../utils/domain-verifier";
import { validateProjectConfig } from "../../utils/project-config";
import { captureTelemetry } from "../../utils/telemetry";
import { isPort, isPrivateGitUrl, SERVICE_NAME_RE, validateComposeServices } from "../../utils/validate";
import { created, fail, ok } from "../response";
import { canAssignTeam } from "../teams/guards";

const TEAM_ASSIGN_MESSAGE = "Team owner or instance admin access is required to assign a project to a team";

const resolveTeamAssignment = async (
	body: any,
	request: Request,
): Promise<{ teamId: string | null } | { status: number; message: string }> => {
	if (!body.teamId) return { teamId: null };
	const team = await getTeamById(String(body.teamId));
	if (!team) return { status: 400, message: "Selected team does not exist" };
	const user = sessionUser(request);
	if (!user || !(await canAssignTeam(user, team.id))) return { status: 403, message: TEAM_ASSIGN_MESSAGE };
	return { teamId: team.id };
};

const validateComposeFields = (body: any): string | null => {
	if (body?.composeService && !SERVICE_NAME_RE.test(String(body.composeService))) {
		return "composeService may only contain letters, numbers, underscores and hyphens";
	}
	if (body?.composePort) {
		const port = Number(body.composePort);
		if (!isPort(port)) {
			return "composePort must be an integer between 1 and 65535";
		}
	}
	if (body?.composeServices) {
		const result = validateComposeServices(body.composeServices);
		if (!result.ok) return result.error;
	}
	return null;
};

export const projectsRoutes = new Elysia()
	.get("/projects", async ({ request }) => {
		const user = sessionUser(request);
		if (!user || isInstanceAdmin(user)) return ok(await listProjects());
		const visible = await listReadableProjectIds(user.id);
		return ok((await listProjects()).filter((project) => visible.has(project.id)));
	})
	.post("/projects/:id/failover", async ({ params: { id }, request, set }) => {
		const guard = await guardProjectAccess(request, id, "develop");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		try {
			const deployment = await failoverProject(id);
			return ok({ deployment }, "Failover initiated");
		} catch (error) {
			const message = error instanceof Error ? error.message : "Failover failed";
			set.status = message.includes("not found") ? 404 : 400;
			return fail(message);
		}
	})
	.get("/projects/:id", async ({ params: { id }, request, set }) => {
		const guard = await guardProjectAccess(request, id, "read");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const project = await getProjectById(id);
		if (!project) {
			set.status = 404;
			return fail("Project not found");
		}
		return ok({ ...project, environments: await listEnvironmentsByProject(id) });
	})
	.post("/projects", async ({ body, request, set }: any) => {
		if (!body?.name) {
			set.status = 400;
			return fail("name is required");
		}
		const validationError = validateComposeFields(body);
		if (validationError) {
			set.status = 400;
			return fail(validationError);
		}
		const projectConfig = validateProjectConfig(body);
		if (projectConfig.error) {
			set.status = 400;
			return fail(projectConfig.error);
		}
		const { resolveDefaultServerId } = await import("../../utils/server-default");
		const serverId = await resolveDefaultServerId(body.serverId);
		if (body.serverId && serverId !== body.serverId) {
			const requestedServer = await getServerById(body.serverId);
			if (!requestedServer) {
				set.status = 400;
				return fail("Requested server not found");
			}
		}
		if (!(await getServerById(serverId))) {
			set.status = 400;
			return fail("Selected server does not exist");
		}
		if (body.repoUrl && isPrivateGitUrl(body.repoUrl)) {
			set.status = 400;
			return fail("Private network Git endpoints are not allowed");
		}
		const teamAssignment = await resolveTeamAssignment(body, request);
		if ("status" in teamAssignment) {
			set.status = teamAssignment.status;
			return fail(teamAssignment.message);
		}
		const project = await createProject({
			name: body.name,
			serverId,
			description: body.description,
			baseDomain: body.baseDomain,
			repoUrl: body.repoUrl,
			repoBranch: body.repoBranch,
			cpuLimit: body.cpuLimit,
			memoryLimitMb: body.memoryLimitMb,
			port: body.port ? Number(body.port) : null,
			sourceDir: body.sourceDir || null,
			sourceType: body.sourceType || "git",
			projectType: body.projectType || "web",
			buildType: body.buildType || "railpack",
			composeService: body.composeService || null,
			composePort: body.composePort ? Number(body.composePort) : null,
			composeServices: body.composeServices
				? typeof body.composeServices === "string"
					? body.composeServices
					: JSON.stringify(body.composeServices)
				: null,
			composeMode: projectConfig.composeMode ?? "managed",
			composeNetworks: projectConfig.composeNetworks ?? [],
			buildCommand: body.buildCommand || undefined,
			installCommand: body.installCommand || undefined,
			outputDir: body.outputDir || undefined,
			startCommand: body.startCommand || undefined,
			gitProvider: body.gitProvider || undefined,
			gitToken: body.gitToken || undefined,
			gitCloneMode: body.gitCloneMode || undefined,
			gitSubmodules: body.gitSubmodules ?? undefined,
			gitLfs: body.gitLfs ?? undefined,
			watchPaths: projectConfig.watchPaths,
			buildArgs: projectConfig.buildArgs,
			buildCachePolicy: body.buildCachePolicy || undefined,
			addHosts: projectConfig.addHosts,
			customRunOptions: projectConfig.customRunOptions,
			dockerfilePath: body.dockerfilePath || undefined,
			dockerTarget: body.dockerTarget || undefined,
			imageRef: body.imageRef || undefined,
			imagePullPolicy: body.imagePullPolicy || undefined,
			registryId: body.registryId || undefined,
			healthCheck: projectConfig.healthCheck ?? undefined,
			restartPolicy: body.restartPolicy || undefined,
			restartMaxRetries: body.restartMaxRetries ?? undefined,
			stopGracePeriodSeconds: body.stopGracePeriodSeconds ?? undefined,
			preDeployCommand: body.preDeployCommand || undefined,
			postDeployCommand: body.postDeployCommand || undefined,
			cancelOlderDeployments: body.cancelOlderDeployments ?? undefined,
			tags: projectConfig.tags ?? undefined,
			maintenanceEnabled: body.maintenanceEnabled ?? undefined,
			maintenanceMessage: body.maintenanceMessage || undefined,
			ownerUserId: sessionUser(request)?.id ?? null,
			teamId: teamAssignment.teamId,
		});

		captureTelemetry("project_created", {
			build_type: project.buildType,
			project_type: project.projectType,
			source_type: project.sourceType,
		}).catch(() => {});
		await captureProjectGithubToken(project.id, body.repoUrl, request?.headers?.get("cookie") ?? null).then(
			(captured) => {
				if (captured) project.hasGithubToken = true;
			},
		);
		return created(project);
	})
	.patch("/projects/:id", async ({ params: { id }, body, request, set }: any) => {
		const changingTeam = body !== null && body !== undefined && "teamId" in body;
		const guard = await guardProjectAccess(request, id, changingTeam ? "admin" : "develop");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const validationError = validateComposeFields(body);
		if (validationError) {
			set.status = 400;
			return fail(validationError);
		}
		const projectConfig = validateProjectConfig(body, { partial: true });
		if (projectConfig.error) {
			set.status = 400;
			return fail(projectConfig.error);
		}
		if (body?.serverId !== undefined && !(await getServerById(body.serverId))) {
			set.status = 400;
			return fail("Selected server does not exist");
		}
		let patchTeamId: string | null | undefined = undefined;
		if (changingTeam) {
			const teamAssignment = await resolveTeamAssignment(body, request);
			if ("status" in teamAssignment) {
				set.status = teamAssignment.status;
				return fail(teamAssignment.message);
			}
			patchTeamId = body.teamId ? teamAssignment.teamId : null;
		}
		const project = await updateProject(id, {
			name: body?.name,
			serverId: body?.serverId,
			description: body?.description,
			baseDomain: body?.baseDomain,
			repoUrl: body?.repoUrl,
			repoBranch: body?.repoBranch,
			cpuLimit: body?.cpuLimit,
			memoryLimitMb: body?.memoryLimitMb,
			port: body?.port ? Number(body.port) : body?.port === null ? null : undefined,
			sourceDir: "sourceDir" in (body ?? {}) ? body.sourceDir || null : undefined,
			projectType: body?.projectType ?? undefined,
			buildType: body?.buildType ?? undefined,
			composeService: "composeService" in (body ?? {}) ? body.composeService || null : undefined,
			composePort: "composePort" in (body ?? {}) ? (body.composePort ? Number(body.composePort) : null) : undefined,
			composeServices:
				"composeServices" in (body ?? {})
					? body.composeServices
						? typeof body.composeServices === "string"
							? body.composeServices
							: JSON.stringify(body.composeServices)
						: null
					: undefined,
			composeMode: "composeMode" in (body ?? {}) ? (projectConfig.composeMode ?? "managed") : undefined,
			composeNetworks: "composeNetworks" in (body ?? {}) ? (projectConfig.composeNetworks ?? []) : undefined,
			buildCommand: "buildCommand" in (body ?? {}) ? body.buildCommand || null : undefined,
			installCommand: "installCommand" in (body ?? {}) ? body.installCommand || null : undefined,
			outputDir: "outputDir" in (body ?? {}) ? body.outputDir || null : undefined,
			startCommand: "startCommand" in (body ?? {}) ? body.startCommand || null : undefined,
			sourceType: body?.sourceType ?? undefined,
			gitProvider: body?.gitProvider ?? undefined,
			gitToken: "gitToken" in (body ?? {}) ? body.gitToken || null : undefined,
			gitCloneMode: body?.gitCloneMode ?? undefined,
			gitSubmodules: body?.gitSubmodules ?? undefined,
			gitLfs: body?.gitLfs ?? undefined,
			watchPaths: "watchPaths" in (body ?? {}) ? (projectConfig.watchPaths ?? []) : undefined,
			buildArgs: "buildArgs" in (body ?? {}) ? (projectConfig.buildArgs ?? {}) : undefined,
			buildCachePolicy: body?.buildCachePolicy ?? undefined,
			addHosts: "addHosts" in (body ?? {}) ? (projectConfig.addHosts ?? []) : undefined,
			customRunOptions: "customRunOptions" in (body ?? {}) ? (projectConfig.customRunOptions ?? []) : undefined,
			dockerfilePath: "dockerfilePath" in (body ?? {}) ? body.dockerfilePath || null : undefined,
			dockerTarget: "dockerTarget" in (body ?? {}) ? body.dockerTarget || null : undefined,
			imageRef: "imageRef" in (body ?? {}) ? body.imageRef || null : undefined,
			imagePullPolicy: body?.imagePullPolicy ?? undefined,
			registryId: "registryId" in (body ?? {}) ? body.registryId || null : undefined,
			healthCheck: "healthCheck" in (body ?? {}) ? projectConfig.healthCheck : undefined,
			restartPolicy: body?.restartPolicy ?? undefined,
			restartMaxRetries:
				"restartMaxRetries" in (body ?? {})
					? body.restartMaxRetries === null
						? null
						: Number(body.restartMaxRetries)
					: undefined,
			stopGracePeriodSeconds:
				"stopGracePeriodSeconds" in (body ?? {})
					? body.stopGracePeriodSeconds === null
						? null
						: Number(body.stopGracePeriodSeconds)
					: undefined,
			preDeployCommand: "preDeployCommand" in (body ?? {}) ? body.preDeployCommand || null : undefined,
			postDeployCommand: "postDeployCommand" in (body ?? {}) ? body.postDeployCommand || null : undefined,
			cancelOlderDeployments: body?.cancelOlderDeployments ?? undefined,
			tags: projectConfig.tags ?? undefined,
			maintenanceEnabled: body?.maintenanceEnabled ?? undefined,
			maintenanceMessage: "maintenanceMessage" in (body ?? {}) ? body.maintenanceMessage || null : undefined,
			teamId: patchTeamId,
		});
		if (!project) {
			set.status = 404;
			return fail("Project not found");
		}
		return ok(project);
	})
	.delete("/projects/:id", async ({ params: { id }, request, set }) => {
		const guard = await guardProjectAccess(request, id, "admin");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const info = await deleteProjectCascade(id);
		if (!info) {
			set.status = 404;
			return fail("Project not found");
		}

		const cleanupFailures = await cleanupProjectContainers(info, {
			getServerById,
			ensureContainerRemoved,
			ensureVolumeRemoved,
			destroyComposeStack,
			dockerRunTry,
		});
		if (cleanupFailures.length > 0) {
			console.error(`Project ${id} cleanup incomplete:`, cleanupFailures);
		}

		for (const { domain, projectName } of info.domains) {
			await removeFromCaddyRoute(domain, id, projectName);
		}

		const caddyFilePath = join(config.caddyRoutesDir, `${info.slug}.caddy`);
		await unlink(caddyFilePath).catch(() => {});
		await reloadCaddy().catch(() => {});

		return ok(null, "Project deleted");
	});
