import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { validateRemoteDeployment } from "../../agents/deployments";
import {
	captureProjectGithubToken,
	createDeployment,
	EnvironmentValidationError,
	getProjectById,
	getServerById,
	resolveRequestedEnvironmentId,
} from "../../db/repo";
import { guardEnvironmentAccess, guardProjectAccess } from "../../utils/access";
import { config } from "../../utils/config";
import { isPrivateGitUrl } from "../../utils/validate";
import { auditRequest } from "../audit";
import { created, fail } from "../response";
import { dispatchDeployment } from "./dispatch";

const readScopedProjectId = (request: Request): string | undefined =>
	(request as any).dequelDeploymentScope as string | undefined;

export const createDeploymentHandler = async ({ request, set }: any) => {
	const contentType = request.headers.get("content-type") ?? "";
	if (!contentType.includes("multipart/form-data")) {
		set.status = 400;
		return fail("Expected multipart/form-data payload");
	}
	const form = await request.formData();
	const sourceType = String(form.get("sourceType") ?? "");
	const projectId = String(form.get("projectId") ?? "").trim() || undefined;
	const scopedProjectId = readScopedProjectId(request);
	if (scopedProjectId && projectId !== scopedProjectId) {
		set.status = 403;
		return fail("API key is scoped to a different project");
	}
	const environmentIdParam = String(form.get("environmentId") ?? "").trim() || undefined;
	const environmentParam = String(form.get("environment") ?? "").trim() || undefined;
	const guard = environmentIdParam
		? await guardEnvironmentAccess(request, environmentIdParam, "develop")
		: await guardProjectAccess(request, projectId, "develop");
	if (guard) {
		set.status = guard.status;
		return fail(guard.message);
	}
	const project = projectId ? await getProjectById(projectId) : null;
	const { resolveDefaultServerId } = await import("../../utils/server-default");
	const serverId = await resolveDefaultServerId(project?.serverId);
	const server = await getServerById(serverId);
	if (!server) {
		set.status = 400;
		return fail("Selected deployment server does not exist");
	}
	const branch = String(form.get("branch") ?? "").trim() || undefined;
	const commitSha = String(form.get("commitSha") ?? "").trim() || undefined;
	const clearCache = form.get("clearCache") === "true";
	const resolvedBranch = branch || (projectId ? (await getProjectById(projectId))?.repoBranch || undefined : undefined);
	if (sourceType !== "git" && sourceType !== "upload" && sourceType !== "compose" && sourceType !== "image") {
		set.status = 400;
		return fail("sourceType must be git, upload, compose, or image");
	}
	let environmentId: string | undefined;
	try {
		environmentId =
			(await resolveRequestedEnvironmentId({
				projectId,
				environmentId: environmentIdParam,
				environment: environmentParam,
			})) ?? undefined;
	} catch (error) {
		if (error instanceof EnvironmentValidationError) {
			set.status = 400;
			return fail(error.message);
		}
		throw error;
	}
	if (sourceType === "image") {
		const imageRef = String(form.get("imageRef") ?? "").trim() || project?.imageRef || "";
		if (!imageRef) {
			set.status = 400;
			return fail("imageRef is required for image source");
		}
		if (server.mode !== "local" && !projectId) {
			set.status = 400;
			return fail("Remote image deployments require a project");
		}
		if (project?.buildType === "compose") {
			set.status = 400;
			return fail("Image deployments are not supported for Compose projects");
		}
		const deployment = await createDeployment({
			projectId,
			serverId,
			sourceType: "image",
			sourceRef: imageRef,
			environmentId,
			environment: environmentParam,
		});
		await dispatchDeployment(deployment, project, server);
		await auditRequest(request, {
			action: "deployment.triggered",
			resourceType: "deployment",
			resourceId: deployment.id,
			details: { sourceType, projectId: projectId ?? null, serverId },
		});
		return created(deployment);
	}
	if (sourceType === "git") {
		const gitUrl = String(form.get("gitUrl") ?? "").trim();
		if (!gitUrl) {
			set.status = 400;
			return fail("gitUrl is required for git source");
		}
		if (isPrivateGitUrl(gitUrl)) {
			set.status = 400;
			return fail("Private network Git endpoints are not allowed");
		}
		if (server.mode === "agent") {
			if (!project) {
				set.status = 400;
				return fail("Remote deployment requires a project");
			}
			const preview = {
				id: "validation",
				projectId: project.id,
				serverId,
				sourceType: "git" as const,
				sourceRef: gitUrl,
				branch: resolvedBranch ?? null,
				commitSha: commitSha ?? null,
			} as any;
			const error = validateRemoteDeployment(preview, project);
			if (error) {
				set.status = 400;
				return fail(error);
			}
		}
		const deployment = await createDeployment({
			projectId,
			serverId,
			sourceType: "git",
			sourceRef: gitUrl,
			branch: resolvedBranch,
			environmentId,
			environment: environmentParam,
			commitSha,
			clearCache,
		});
		if (projectId) {
			await captureProjectGithubToken(projectId, gitUrl, request.headers.get("cookie"));
		}
		await dispatchDeployment(deployment, project, server);
		await auditRequest(request, {
			action: "deployment.triggered",
			resourceType: "deployment",
			resourceId: deployment.id,
			details: { sourceType, projectId: projectId ?? null, serverId },
		});
		return created(deployment);
	}
	const file = form.get("archive");
	if (server.mode === "agent" || server.mode === "ssh") {
		set.status = 400;
		return fail("Remote servers currently support Git deployments only");
	}
	if (!(file instanceof File)) {
		set.status = 400;
		return fail("archive file is required for upload source");
	}
	const safeName = basename(file.name || "project.zip").replace(/[^a-zA-Z0-9._-]/g, "_");
	if (![".zip", ".tar", ".tar.gz", ".tgz"].some((ext) => safeName.toLowerCase().endsWith(ext))) {
		set.status = 400;
		return fail("Unsupported archive format. Use .zip, .tar, .tar.gz, or .tgz");
	}
	if (file.size === 0) {
		set.status = 400;
		return fail("Archive file is empty");
	}
	const uploadsDir = join(config.workspaceRoot, "uploads");
	await mkdir(uploadsDir, { recursive: true });
	const uploadPath = join(uploadsDir, `${Date.now()}-${safeName}`);
	const bytes = new Uint8Array(await file.arrayBuffer());
	await writeFile(uploadPath, bytes);
	const deployment = await createDeployment({
		projectId,
		serverId,
		sourceType: "upload",
		sourceRef: uploadPath,
		branch: resolvedBranch,
		environmentId,
		environment: environmentParam,
		clearCache,
	});
	await dispatchDeployment(deployment, project, server);
	await auditRequest(request, {
		action: "deployment.triggered",
		resourceType: "deployment",
		resourceId: deployment.id,
		details: { sourceType, projectId: projectId ?? null, serverId },
	});
	return created(deployment);
};
