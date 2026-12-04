import { randomUUID } from "node:crypto";
import { and, desc, eq, getTableColumns, inArray, ne } from "drizzle-orm";
import type { CreateDeploymentInput, Deployment, DeploymentLog, DeploymentStatus, LogEvent } from "../../types";
import { getDb } from "../db-provider";
import { deploymentLogs, deployments, environments } from "../schema";
import { EnvironmentValidationError, getEnvironmentById, resolveEnvironmentIdForSlug } from "./environments";
import { formatTimestamp, getRowsAffected, now, pickDefined } from "./helpers";

const DEPLOYMENT_STATUS_PATCH_FIELDS = [
	"imageTag",
	"containerName",
	"liveUrl",
	"failureReason",
	"replicas",
] as const satisfies readonly (keyof typeof deployments.$inferInsert)[];

const deploymentSelection = {
	...getTableColumns(deployments),
	environmentName: environments.name,
	environmentSlug: environments.slug,
};

const mapDeployment = (
	row: typeof deployments.$inferSelect & { environmentName?: string | null; environmentSlug?: string | null },
): Deployment => ({
	id: row.id,
	projectId: row.projectId,
	serverId: row.serverId ?? null,
	sourceType: row.sourceType as Deployment["sourceType"],
	sourceRef: row.sourceRef,
	status: row.status as DeploymentStatus,
	imageTag: row.imageTag,
	containerName: row.containerName,
	routePath: row.routePath,
	liveUrl: row.liveUrl,
	branch: row.branch,
	commitSha: row.commitSha,
	replicas: row.replicas,
	environmentId: row.environmentId,
	environmentName: row.environmentName ?? null,
	environmentSlug: row.environmentSlug ?? null,
	failureReason: row.failureReason,
	clearCache: Boolean(row.clearCache),
	finishedAt: row.finishedAt ? formatTimestamp(row.finishedAt) : null,
	createdAt: formatTimestamp(row.createdAt),
	updatedAt: formatTimestamp(row.updatedAt),
});

type Db = Awaited<ReturnType<typeof getDb>>;

const deploymentQuery = (db: Db) =>
	db
		.select(deploymentSelection)
		.from(deployments)
		.leftJoin(environments, eq(deployments.environmentId, environments.id));

const resolveEnvironmentForCreate = async (input: CreateDeploymentInput): Promise<string | null> => {
	if (input.environmentId?.trim()) {
		const env = await getEnvironmentById(input.environmentId.trim());
		if (!env) throw new EnvironmentValidationError("Deployment environment not found");
		if (input.projectId && env.projectId !== input.projectId) {
			throw new EnvironmentValidationError("Deployment environment does not belong to this project");
		}
		return env.id;
	}
	if (!input.projectId) return null;
	return resolveEnvironmentIdForSlug(input.projectId, input.environment?.trim() ?? "");
};

export const createDeployment = async (input: CreateDeploymentInput): Promise<Deployment> => {
	const id = randomUUID();
	const timestamp = now();
	const environmentId = await resolveEnvironmentForCreate(input);
	const db = await getDb();
	await db
		.insert(deployments)
		.values({
			id,
			projectId: input.projectId ?? null,
			serverId: input.serverId ?? null,
			sourceType: input.sourceType,
			sourceRef: input.sourceRef,
			status: "pending",
			routePath: `/apps/${id}`,
			branch: input.branch ?? null,
			commitSha: input.commitSha ?? null,
			environmentId,
			clearCache: !!input.clearCache,
			createdAt: timestamp,
			updatedAt: timestamp,
		})
		.execute();
	const [row] = await deploymentQuery(db).where(eq(deployments.id, id)).limit(1).execute();
	return mapDeployment(row);
};

export const listDeployments = async (projectId?: string, offset = 0, limit = 50): Promise<Deployment[]> => {
	const db = await getDb();
	const query = projectId ? deploymentQuery(db).where(eq(deployments.projectId, projectId)) : deploymentQuery(db);
	const rows = await query.orderBy(desc(deployments.createdAt)).limit(limit).offset(offset).execute();
	return rows.map(mapDeployment);
};

export const getLatestRunningDeployment = async (
	projectId: string,
	environmentId?: string | null,
): Promise<Deployment | null> => {
	const db = await getDb();
	const conditions = [eq(deployments.projectId, projectId), eq(deployments.status, "running")];
	if (environmentId) conditions.push(eq(deployments.environmentId, environmentId));
	const [row] = await deploymentQuery(db)
		.where(and(...conditions))
		.orderBy(desc(deployments.createdAt))
		.limit(1)
		.execute();
	return row ? mapDeployment(row) : null;
};

export const listDeploymentsForProjects = async (
	projectIds: string[],
	offset = 0,
	limit = 50,
): Promise<Deployment[]> => {
	if (projectIds.length === 0) return [];
	const db = await getDb();
	const rows = await deploymentQuery(db)
		.where(inArray(deployments.projectId, projectIds))
		.orderBy(desc(deployments.createdAt))
		.limit(limit)
		.offset(offset)
		.execute();
	return rows.map(mapDeployment);
};

export const countDeploymentsForProjects = async (projectIds: string[]): Promise<number> => {
	if (projectIds.length === 0) return 0;
	const db = await getDb();
	const rows = await db.select().from(deployments).where(inArray(deployments.projectId, projectIds)).execute();
	return rows.length;
};

export const countDeployments = async (projectId?: string): Promise<number> => {
	const db = await getDb();
	const rows = projectId
		? await db.select().from(deployments).where(eq(deployments.projectId, projectId)).execute()
		: await db.select().from(deployments).execute();
	return rows.length;
};

export const getDeploymentById = async (id: string): Promise<Deployment | null> => {
	const db = await getDb();
	const [row] = await deploymentQuery(db).where(eq(deployments.id, id)).limit(1).execute();
	return row ? mapDeployment(row) : null;
};

export const updateDeploymentCommitSha = async (id: string, commitSha: string) => {
	const db = await getDb();
	await db.update(deployments).set({ commitSha, updatedAt: now() }).where(eq(deployments.id, id)).execute();
};

const ACTIVE_STATUSES: DeploymentStatus[] = ["pending", "building", "deploying"];

const STAMP_FINISHED_UNCONDITIONALLY: DeploymentStatus[] = ["running", "failed"];

type Tx = Parameters<Parameters<Awaited<ReturnType<typeof getDb>>["transaction"]>[0]>[0];

import { captureTelemetry } from "../../utils/telemetry";

export const applyStatusUpdate = async (
	tx: Tx | Awaited<ReturnType<typeof getDb>>,
	id: string,
	status: DeploymentStatus,
	patch: Partial<Pick<Deployment, "imageTag" | "containerName" | "liveUrl" | "failureReason" | "replicas">> = {},
) => {
	const [existing] = await tx
		.select({ finishedAt: deployments.finishedAt })
		.from(deployments)
		.where(eq(deployments.id, id))
		.execute();
	const timestamp = now();
	const shouldStampFinished =
		!ACTIVE_STATUSES.includes(status) && (!existing?.finishedAt || STAMP_FINISHED_UNCONDITIONALLY.includes(status));
	const updates: Partial<typeof deployments.$inferInsert> = {
		status,
		...pickDefined(patch, DEPLOYMENT_STATUS_PATCH_FIELDS),
		...(shouldStampFinished ? { finishedAt: timestamp } : {}),
		updatedAt: timestamp,
	};
	await tx.update(deployments).set(updates).where(eq(deployments.id, id)).execute();

	if (status === "running" || status === "failed") {
		captureTelemetry("deployment_executed", {
			status,
			has_failure_reason: Boolean(patch.failureReason),
		}).catch(() => {});
	}
};

export const updateDeploymentStatus = async (
	id: string,
	status: DeploymentStatus,
	patch: Partial<Pick<Deployment, "imageTag" | "containerName" | "liveUrl" | "failureReason" | "replicas">> = {},
) => {
	const db = await getDb();
	await applyStatusUpdate(db, id, status, patch);
};

export const activateDeployment = async (
	id: string,
	patch: Partial<Pick<Deployment, "imageTag" | "containerName" | "liveUrl" | "failureReason" | "replicas">> = {},
): Promise<boolean> => {
	const db = await getDb();
	const guarded = await db
		.update(deployments)
		.set({ status: "running", updatedAt: now() })
		.where(and(eq(deployments.id, id), ne(deployments.status, "failed"), ne(deployments.status, "inactive")))
		.returning({ id: deployments.id })
		.execute();
	if (guarded.length === 0) return false;
	await applyStatusUpdate(db, id, "running", patch);
	return true;
};

export const deleteDeploymentAndLogs = async (id: string): Promise<boolean> => {
	const db = await getDb();
	await db.delete(deploymentLogs).where(eq(deploymentLogs.deploymentId, id)).execute();
	const result = await db.delete(deployments).where(eq(deployments.id, id)).execute();
	return getRowsAffected(result) > 0;
};

const seqMap = new Map<string, number>();

export const appendLog = async (
	deploymentId: string,
	stage: LogEvent["stage"],
	message: string,
): Promise<DeploymentLog> => {
	const db = await getDb();
	if (!seqMap.has(deploymentId)) {
		const [row] = await db
			.select({ maxSeq: deploymentLogs.sequence })
			.from(deploymentLogs)
			.where(eq(deploymentLogs.deploymentId, deploymentId))
			.orderBy(desc(deploymentLogs.sequence))
			.limit(1)
			.execute();
		seqMap.set(deploymentId, row?.maxSeq ?? 0);
	}
	const sequence = (seqMap.get(deploymentId) ?? 0) + 1;
	seqMap.set(deploymentId, sequence);

	const createdAt = now();
	const [inserted] = await db
		.insert(deploymentLogs)
		.values({
			deploymentId,
			sequence,
			stage,
			message,
			createdAt,
		})
		.returning({ id: deploymentLogs.id });
	return {
		id: inserted.id,
		deploymentId,
		sequence,
		stage: stage as DeploymentLog["stage"],
		message,
		createdAt,
	};
};

export const getLogs = async (deploymentId: string): Promise<DeploymentLog[]> => {
	const db = await getDb();
	const rows = await db
		.select()
		.from(deploymentLogs)
		.where(eq(deploymentLogs.deploymentId, deploymentId))
		.orderBy(deploymentLogs.sequence)
		.execute();
	return rows.map((r) => ({
		id: r.id,
		deploymentId: r.deploymentId,
		sequence: r.sequence,
		stage: r.stage as DeploymentLog["stage"],
		message: r.message,
		createdAt: r.createdAt,
	}));
};
