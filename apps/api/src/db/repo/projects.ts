import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { CreateProjectInput, Project } from "../../types";
import { config } from "../../utils/config";
import { decryptValue, encryptValue } from "../../utils/crypto";
import { getDb } from "../db-provider";
import {
	alerts,
	databases,
	deploymentLogs,
	deployments,
	domains,
	environmentVariables,
	projects,
	scalingPolicies,
	volumes,
} from "../schema";
import { getOrCreateProductionEnvironment } from "./environments";
import { formatTimestamp, getRowsAffected, now } from "./helpers";

export interface ProjectCleanupInfo {
	isCompose: boolean;
	projectServerId: string | null;
	deploymentTargets: {
		id: string;
		containerName: string | null;
		imageTag: string | null;
		serverId: string | null;
	}[];
	databaseTargets: {
		containerName: string | null;
		proxyContainerName: string | null;
		serverId: string | null;
	}[];
	databaseVolumes: { volumeName: string; serverId: string | null }[];
	volumeDockerNames: string[];
	domains: { domain: string; projectName: string }[];
	slug: string;
	projectName: string;
}

const mapProject = (row: typeof projects.$inferSelect): Project => {
	const hasGitToken = !!(row.gitTokenEncrypted && row.gitTokenIv && row.gitTokenTag);
	return {
		id: row.id,
		serverId: row.serverId ?? null,
		name: row.name,
		description: row.description,
		repoUrl: row.repoUrl,
		repoBranch: row.repoBranch,
		baseDomain: row.baseDomain,
		cpuLimit: row.cpuLimit,
		memoryLimitMb: row.memoryLimitMb,
		port: row.port ?? null,
		sourceDir: row.sourceDir ?? null,
		sourceType: row.sourceType,
		projectType: row.projectType,
		buildType: row.buildType,
		composeService: row.composeService ?? null,
		composePort: row.composePort ?? null,
		composeServices: row.composeServices ?? null,
		composeMode: (row.composeMode ?? "managed") as Project["composeMode"],
		composeNetworks: Array.isArray(row.composeNetworks) ? (row.composeNetworks as string[]) : [],
		buildCommand: row.buildCommand ?? null,
		installCommand: row.installCommand ?? null,
		outputDir: row.outputDir ?? null,
		startCommand: row.startCommand ?? null,
		gitProvider: (row.gitProvider ?? "github") as Project["gitProvider"],
		hasGitToken,
		gitCloneMode: (row.gitCloneMode ?? "shallow") as Project["gitCloneMode"],
		gitSubmodules: Boolean(row.gitSubmodules),
		gitLfs: Boolean(row.gitLfs),
		watchPaths: Array.isArray(row.watchPaths) ? (row.watchPaths as string[]) : [],
		buildArgs:
			row.buildArgs && typeof row.buildArgs === "object" && !Array.isArray(row.buildArgs)
				? (row.buildArgs as Record<string, string>)
				: {},
		buildCachePolicy: (row.buildCachePolicy ?? "default") as Project["buildCachePolicy"],
		addHosts: Array.isArray(row.addHosts) ? (row.addHosts as string[]) : [],
		customRunOptions: Array.isArray(row.customRunOptions) ? (row.customRunOptions as string[]) : [],
		dockerfilePath: row.dockerfilePath ?? null,
		dockerTarget: row.dockerTarget ?? null,
		imageRef: row.imageRef ?? null,
		imagePullPolicy: (row.imagePullPolicy ?? "always") as Project["imagePullPolicy"],
		registryId: row.registryId ?? null,
		healthCheck: (row.healthCheck as Project["healthCheck"]) ?? null,
		restartPolicy: (row.restartPolicy ?? "unless-stopped") as Project["restartPolicy"],
		restartMaxRetries: row.restartMaxRetries ?? null,
		stopGracePeriodSeconds: row.stopGracePeriodSeconds ?? null,
		preDeployCommand: row.preDeployCommand ?? null,
		postDeployCommand: row.postDeployCommand ?? null,
		cancelOlderDeployments: Boolean(row.cancelOlderDeployments),
		tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
		deployWebhookToken: row.deployWebhookToken ?? null,
		maintenanceEnabled: Boolean(row.maintenanceEnabled),
		maintenanceMessage: row.maintenanceMessage ?? null,
		hasGithubToken: hasGitToken || !!(row.githubTokenEncrypted && row.githubTokenIv && row.githubTokenTag),
		ownerUserId: row.ownerUserId ?? null,
		teamId: row.teamId ?? null,
		createdAt: formatTimestamp(row.createdAt),
		updatedAt: formatTimestamp(row.updatedAt),
	};
};

const encryptGitToken = (token: string | null | undefined) => {
	if (!token) return { encrypted: null, iv: null, tag: null };
	const enc = encryptValue(token, config.envEncryptionKey);
	return { encrypted: enc.encrypted, iv: enc.iv, tag: enc.tag };
};

export const createProject = async (input: CreateProjectInput): Promise<Project> => {
	const id = randomUUID();
	const timestamp = now();
	const token = encryptGitToken(input.gitToken);
	const db = await getDb();
	await db
		.insert(projects)
		.values({
			id,
			serverId: input.serverId ?? "local",
			name: input.name,
			description: input.description ?? null,
			repoUrl: input.repoUrl ?? null,
			repoBranch: input.repoBranch ?? null,
			baseDomain: input.baseDomain ?? null,
			cpuLimit: input.cpuLimit ?? null,
			memoryLimitMb: input.memoryLimitMb ?? null,
			port: input.port ?? null,
			sourceDir: input.sourceDir ?? null,
			sourceType: input.sourceType ?? "git",
			projectType: input.projectType ?? "web",
			buildType: input.buildType ?? "railpack",
			composeService: input.composeService ?? null,
			composePort: input.composePort ?? null,
			composeServices: input.composeServices ?? null,
			composeMode: input.composeMode ?? "managed",
			composeNetworks: input.composeNetworks ?? [],
			buildCommand: input.buildCommand ?? null,
			installCommand: input.installCommand ?? null,
			outputDir: input.outputDir ?? null,
			startCommand: input.startCommand ?? null,
			gitProvider: input.gitProvider ?? "github",
			gitTokenEncrypted: token.encrypted,
			gitTokenIv: token.iv,
			gitTokenTag: token.tag,
			gitCloneMode: input.gitCloneMode ?? "shallow",
			gitSubmodules: input.gitSubmodules ?? false,
			gitLfs: input.gitLfs ?? false,
			watchPaths: input.watchPaths ?? [],
			buildArgs: input.buildArgs ?? {},
			buildCachePolicy: input.buildCachePolicy ?? "default",
			addHosts: input.addHosts ?? [],
			customRunOptions: input.customRunOptions ?? [],
			dockerfilePath: input.dockerfilePath ?? "Dockerfile",
			dockerTarget: input.dockerTarget ?? null,
			imageRef: input.imageRef ?? null,
			imagePullPolicy: input.imagePullPolicy ?? "always",
			registryId: input.registryId ?? null,
			healthCheck: input.healthCheck ?? null,
			restartPolicy: input.restartPolicy ?? "unless-stopped",
			restartMaxRetries: input.restartMaxRetries ?? null,
			stopGracePeriodSeconds: input.stopGracePeriodSeconds ?? 10,
			preDeployCommand: input.preDeployCommand ?? null,
			postDeployCommand: input.postDeployCommand ?? null,
			cancelOlderDeployments: input.cancelOlderDeployments ?? false,
			tags: input.tags ?? [],
			deployWebhookToken: input.deployWebhookToken ?? randomUUID().replace(/-/g, ""),
			maintenanceEnabled: input.maintenanceEnabled ?? false,
			maintenanceMessage: input.maintenanceMessage ?? null,
			ownerUserId: input.ownerUserId ?? null,
			teamId: input.teamId ?? null,
			createdAt: timestamp,
			updatedAt: timestamp,
		})
		.execute();
	await getOrCreateProductionEnvironment(id);
	const [row] = await db.select().from(projects).where(eq(projects.id, id)).execute();
	return mapProject(row);
};

export const updateProjectGithubToken = async (
	id: string,
	encrypted: string | null,
	iv: string | null,
	tag: string | null,
): Promise<void> => {
	const db = await getDb();
	await db
		.update(projects)
		.set({ githubTokenEncrypted: encrypted, githubTokenIv: iv, githubTokenTag: tag })
		.where(eq(projects.id, id))
		.execute();
};

export const getProjectGitToken = async (id: string): Promise<string | null> => {
	const db = await getDb();
	const [row] = await db
		.select({
			encrypted: projects.gitTokenEncrypted,
			iv: projects.gitTokenIv,
			tag: projects.gitTokenTag,
		})
		.from(projects)
		.where(eq(projects.id, id))
		.execute();
	if (!row?.encrypted || !row?.iv || !row?.tag) return null;
	try {
		return decryptValue(row.encrypted, row.iv, row.tag, config.envEncryptionKey);
	} catch {
		return null;
	}
};

export const getProjectGithubToken = async (id: string): Promise<string | null> => {
	const db = await getDb();
	const [row] = await db
		.select({
			encrypted: projects.githubTokenEncrypted,
			iv: projects.githubTokenIv,
			tag: projects.githubTokenTag,
		})
		.from(projects)
		.where(eq(projects.id, id))
		.execute();
	if (row?.encrypted && row?.iv && row?.tag) {
		try {
			return decryptValue(row.encrypted, row.iv, row.tag, config.envEncryptionKey);
		} catch {}
	}
	return getProjectGitToken(id);
};

export const regenerateDeployWebhookToken = async (id: string): Promise<string | null> => {
	const token = randomUUID().replace(/-/g, "");
	const db = await getDb();
	const result = await db
		.update(projects)
		.set({ deployWebhookToken: token, updatedAt: now() })
		.where(eq(projects.id, id))
		.execute();
	if (getRowsAffected(result) === 0) return null;
	return token;
};

export const captureProjectGithubToken = async (
	projectId: string,
	gitUrl: string | null | undefined,
	cookieHeader: string | null,
): Promise<boolean> => {
	try {
		if (!gitUrl || !/^https:\/\/github\.com\//i.test(gitUrl.trim()) || !cookieHeader) return false;
		const { getGithubSession } = await import("./github-sessions");
		const match = cookieHeader.match(/(?:^|;\s*)github_session=([^;]+)/);
		if (!match) return false;
		const token = await getGithubSession(match[1]);
		if (!token) return false;
		const enc = encryptValue(token, config.envEncryptionKey);
		await updateProjectGithubToken(projectId, enc.encrypted, enc.iv, enc.tag);
		return true;
	} catch {
		return false;
	}
};

export const listProjects = async (): Promise<Project[]> => {
	const db = await getDb();
	const rows = await db.select().from(projects).orderBy(projects.name).execute();
	return rows.map(mapProject);
};

export const getProjectById = async (id: string): Promise<Project | null> => {
	const db = await getDb();
	const [row] = await db.select().from(projects).where(eq(projects.id, id)).execute();
	return row ? mapProject(row) : null;
};

export const getProjectByDeployWebhookToken = async (token: string): Promise<Project | null> => {
	const db = await getDb();
	const [row] = await db.select().from(projects).where(eq(projects.deployWebhookToken, token)).execute();
	return row ? mapProject(row) : null;
};

export const listProjectsByTag = async (tag: string): Promise<Project[]> => {
	const db = await getDb();
	const rows = await db.select().from(projects).orderBy(projects.name).execute();
	return rows.map(mapProject).filter((p) => p.tags.includes(tag));
};

export const updateProject = async (id: string, patch: Partial<CreateProjectInput>): Promise<Project | null> => {
	const existing = await getProjectById(id);
	if (!existing) return null;
	const db = await getDb();
	const updates: Record<string, unknown> = { updatedAt: now() };
	if (patch.name !== undefined) updates.name = patch.name;
	if (patch.serverId !== undefined) updates.serverId = patch.serverId;
	if (patch.description !== undefined) updates.description = patch.description;
	if (patch.repoUrl !== undefined) updates.repoUrl = patch.repoUrl;
	if (patch.repoBranch !== undefined) updates.repoBranch = patch.repoBranch;
	if (patch.baseDomain !== undefined) updates.baseDomain = patch.baseDomain;
	if (patch.cpuLimit !== undefined) updates.cpuLimit = patch.cpuLimit;
	if (patch.memoryLimitMb !== undefined) updates.memoryLimitMb = patch.memoryLimitMb;
	if (patch.port !== undefined) updates.port = patch.port;
	if (patch.sourceDir !== undefined) updates.sourceDir = patch.sourceDir;
	if (patch.projectType !== undefined) updates.projectType = patch.projectType;
	if (patch.buildType !== undefined) updates.buildType = patch.buildType;
	if (patch.composeService !== undefined) updates.composeService = patch.composeService;
	if (patch.composePort !== undefined) updates.composePort = patch.composePort;
	if (patch.composeServices !== undefined) updates.composeServices = patch.composeServices;
	if (patch.composeMode !== undefined) updates.composeMode = patch.composeMode;
	if (patch.composeNetworks !== undefined) updates.composeNetworks = patch.composeNetworks;
	if (patch.buildCommand !== undefined) updates.buildCommand = patch.buildCommand;
	if (patch.installCommand !== undefined) updates.installCommand = patch.installCommand;
	if (patch.outputDir !== undefined) updates.outputDir = patch.outputDir;
	if (patch.startCommand !== undefined) updates.startCommand = patch.startCommand;
	if (patch.gitProvider !== undefined) updates.gitProvider = patch.gitProvider;
	if (patch.gitCloneMode !== undefined) updates.gitCloneMode = patch.gitCloneMode;
	if (patch.gitSubmodules !== undefined) updates.gitSubmodules = patch.gitSubmodules;
	if (patch.gitLfs !== undefined) updates.gitLfs = patch.gitLfs;
	if (patch.watchPaths !== undefined) updates.watchPaths = patch.watchPaths;
	if (patch.buildArgs !== undefined) updates.buildArgs = patch.buildArgs;
	if (patch.buildCachePolicy !== undefined) updates.buildCachePolicy = patch.buildCachePolicy;
	if (patch.addHosts !== undefined) updates.addHosts = patch.addHosts;
	if (patch.customRunOptions !== undefined) updates.customRunOptions = patch.customRunOptions;
	if (patch.gitToken !== undefined) {
		const token = encryptGitToken(patch.gitToken);
		updates.gitTokenEncrypted = token.encrypted;
		updates.gitTokenIv = token.iv;
		updates.gitTokenTag = token.tag;
	}
	if (patch.dockerfilePath !== undefined) updates.dockerfilePath = patch.dockerfilePath || "Dockerfile";
	if (patch.dockerTarget !== undefined) updates.dockerTarget = patch.dockerTarget;
	if (patch.imageRef !== undefined) updates.imageRef = patch.imageRef;
	if (patch.imagePullPolicy !== undefined) updates.imagePullPolicy = patch.imagePullPolicy;
	if (patch.registryId !== undefined) updates.registryId = patch.registryId;
	if (patch.healthCheck !== undefined) updates.healthCheck = patch.healthCheck;
	if (patch.restartPolicy !== undefined) updates.restartPolicy = patch.restartPolicy;
	if (patch.restartMaxRetries !== undefined) updates.restartMaxRetries = patch.restartMaxRetries;
	if (patch.stopGracePeriodSeconds !== undefined) updates.stopGracePeriodSeconds = patch.stopGracePeriodSeconds;
	if (patch.preDeployCommand !== undefined) updates.preDeployCommand = patch.preDeployCommand;
	if (patch.postDeployCommand !== undefined) updates.postDeployCommand = patch.postDeployCommand;
	if (patch.cancelOlderDeployments !== undefined) updates.cancelOlderDeployments = patch.cancelOlderDeployments;
	if (patch.tags !== undefined) updates.tags = patch.tags;
	if (patch.deployWebhookToken !== undefined) updates.deployWebhookToken = patch.deployWebhookToken;
	if (patch.maintenanceEnabled !== undefined) updates.maintenanceEnabled = patch.maintenanceEnabled;
	if (patch.maintenanceMessage !== undefined) updates.maintenanceMessage = patch.maintenanceMessage;
	if (patch.ownerUserId !== undefined) updates.ownerUserId = patch.ownerUserId;
	if (patch.teamId !== undefined) updates.teamId = patch.teamId;
	await db.update(projects).set(updates).where(eq(projects.id, id)).execute();
	return getProjectById(id);
};

export const deleteProject = async (id: string): Promise<boolean> => {
	const db = await getDb();
	return getRowsAffected(await db.delete(projects).where(eq(projects.id, id)).execute()) > 0;
};

export const countProjectsOwnedByTeam = async (teamId: string): Promise<number> => {
	const db = await getDb();
	const [row] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(projects)
		.where(eq(projects.teamId, teamId))
		.execute();
	return Number(row?.n ?? 0);
};

export const deleteProjectCascade = async (id: string): Promise<ProjectCleanupInfo | null> => {
	const project = await getProjectById(id);
	if (!project) return null;

	const slug = project.name
		? project.name
				.toLowerCase()
				.replace(/[^a-z0-9-]+/g, "-")
				.replace(/^-+|-+$/g, "")
				.slice(0, 63)
		: id;

	const db = await getDb();

	const depRows = await db
		.select({
			id: deployments.id,
			containerName: deployments.containerName,
			imageTag: deployments.imageTag,
			serverId: deployments.serverId,
		})
		.from(deployments)
		.where(eq(deployments.projectId, id))
		.execute();
	const deploymentTargets = depRows.map((d) => ({
		id: d.id,
		containerName: d.containerName,
		imageTag: d.imageTag,
		serverId: d.serverId,
	}));

	for (const dep of depRows) {
		await db.delete(deploymentLogs).where(eq(deploymentLogs.deploymentId, dep.id)).execute();
	}
	await db.delete(deployments).where(eq(deployments.projectId, id)).execute();
	await db.delete(environmentVariables).where(eq(environmentVariables.projectId, id)).execute();

	const volRows = await db
		.select({ dockerVolumeName: volumes.dockerVolumeName })
		.from(volumes)
		.where(eq(volumes.projectId, id))
		.execute();
	const volumeDockerNames = volRows.filter((v) => v.dockerVolumeName).map((v) => v.dockerVolumeName!);
	await db.delete(volumes).where(eq(volumes.projectId, id)).execute();

	const dbRows = await db
		.select({
			containerName: databases.containerName,
			proxyContainerName: databases.proxyContainerName,
			serverId: databases.serverId,
			volumeName: databases.volumeName,
		})
		.from(databases)
		.where(eq(databases.projectId, id))
		.execute();
	const databaseTargets = dbRows.map((d) => ({
		containerName: d.containerName,
		proxyContainerName: d.proxyContainerName,
		serverId: d.serverId,
	}));
	const databaseVolumes = dbRows
		.filter((d) => d.volumeName)
		.map((d) => ({ volumeName: d.volumeName as string, serverId: d.serverId }));
	await db.update(databases).set({ projectId: null, updatedAt: now() }).where(eq(databases.projectId, id)).execute();

	const domainRows = await db
		.select({ domain: domains.domain })
		.from(domains)
		.where(eq(domains.projectId, id))
		.execute();
	const domainInfo = domainRows.map((d) => ({ domain: d.domain, projectName: project.name ?? id }));
	await db.delete(domains).where(eq(domains.projectId, id)).execute();

	await db.delete(scalingPolicies).where(eq(scalingPolicies.projectId, id)).execute();
	await db.delete(alerts).where(eq(alerts.projectId, id)).execute();
	await db.delete(projects).where(eq(projects.id, id)).execute();

	return {
		isCompose: project.buildType === "compose",
		projectServerId: project.serverId ?? null,
		deploymentTargets,
		databaseTargets,
		databaseVolumes,
		volumeDockerNames,
		domains: domainInfo,
		slug,
		projectName: project.name ?? id,
	};
};
