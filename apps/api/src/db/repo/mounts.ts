import { randomUUID } from "node:crypto";
import { and, desc, eq, getTableColumns, isNull, or } from "drizzle-orm";
import type { CreateMountInput, Mount, MountType, UpdateMountInput } from "../../types";
import { getDb } from "../db-provider";
import { environments, mounts } from "../schema";
import { formatTimestamp, getRowsAffected, isUniqueViolation, now } from "./helpers";
import { getPlatformSettings } from "./platform-settings";

export class MountValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MountValidationError";
	}
}

export const mountDockerVolumeName = (projectId: string, mountId: string): string => {
	const idPart = projectId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 20);
	const keyPart = mountId.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 60);
	return `dq-${idPart}-${keyPart}`;
};

const MOUNT_TYPES: MountType[] = ["volume", "bind", "file"];

const assertMountType = (value: unknown): MountType => {
	const type = String(value) as MountType;
	if (!MOUNT_TYPES.includes(type)) throw new MountValidationError("type must be volume, bind, or file");
	return type;
};

const hasTraversal = (segments: string[]) => segments.some((segment) => segment === "..");

const assertAbsolutePath = (value: string, label: string) => {
	if (!value.startsWith("/")) throw new MountValidationError(`${label} must be an absolute path`);
	if (value.includes("\0")) throw new MountValidationError(`${label} contains invalid characters`);
	if (hasTraversal(value.split("/"))) throw new MountValidationError(`${label} must not contain .. segments`);
};

const pathMatchesPrefix = (path: string, prefix: string) =>
	path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);

const assertAllowlisted = async (hostPath: string) => {
	const { bindMountAllowlist } = await getPlatformSettings();
	if (bindMountAllowlist.length === 0) return;
	if (bindMountAllowlist.some((prefix) => pathMatchesPrefix(hostPath, prefix))) return;
	throw new MountValidationError(
		`Bind mount host path ${hostPath} is not within an allowed prefix (${bindMountAllowlist.join(", ")})`,
	);
};

const assertEnvironment = async (projectId: string, environmentId: string | null) => {
	if (!environmentId) return null;
	const db = await getDb();
	const [env] = await db
		.select({ id: environments.id })
		.from(environments)
		.where(and(eq(environments.id, environmentId), eq(environments.projectId, projectId)))
		.execute();
	if (!env) throw new MountValidationError("Environment does not belong to this project");
	return environmentId;
};

const mountSelection = {
	...getTableColumns(mounts),
	environmentName: environments.name,
	environmentSlug: environments.slug,
};

type MountRow = typeof mounts.$inferSelect & {
	environmentName?: string | null;
	environmentSlug?: string | null;
};

const mapMount = (row: MountRow): Mount => ({
	id: row.id,
	projectId: row.projectId,
	environmentId: row.environmentId,
	environmentName: row.environmentName ?? null,
	environmentSlug: row.environmentSlug ?? null,
	type: row.type as MountType,
	name: row.name,
	hostPath: row.hostPath,
	content: row.content,
	targetPath: row.targetPath,
	volumeName: row.type === "volume" ? mountDockerVolumeName(row.projectId, row.id) : null,
	createdAt: formatTimestamp(row.createdAt),
	updatedAt: formatTimestamp(row.updatedAt),
});

const mountQuery = (db: Awaited<ReturnType<typeof getDb>>) =>
	db.select(mountSelection).from(mounts).leftJoin(environments, eq(mounts.environmentId, environments.id));

export const createMount = async (projectId: string, input: CreateMountInput): Promise<Mount> => {
	const name = input.name?.trim();
	if (!name) throw new MountValidationError("name is required");
	const type = assertMountType(input.type);
	const targetPath = input.targetPath?.trim() ?? "";
	if (!targetPath) throw new MountValidationError("targetPath is required");
	assertAbsolutePath(targetPath, "targetPath");

	let hostPath: string | null = null;
	let content: string | null = null;
	if (type === "bind") {
		hostPath = input.hostPath?.trim() ?? "";
		if (!hostPath) throw new MountValidationError("hostPath is required for bind mounts");
		assertAbsolutePath(hostPath, "hostPath");
		await assertAllowlisted(hostPath);
	} else if (type === "file") {
		content = input.content ?? "";
		if (!content) throw new MountValidationError("content is required for file mounts");
	} else if (input.hostPath?.trim() || input.content) {
		throw new MountValidationError("hostPath and content are not allowed for volume mounts");
	}

	const environmentId = await assertEnvironment(projectId, input.environmentId ?? null);

	const db = await getDb();
	const id = randomUUID();
	const timestamp = now();
	try {
		await db
			.insert(mounts)
			.values({
				id,
				projectId,
				environmentId,
				type,
				name,
				hostPath,
				content,
				targetPath,
				createdAt: timestamp,
				updatedAt: timestamp,
			})
			.execute();
	} catch (error) {
		if (isUniqueViolation(error))
			throw new MountValidationError("A mount with this name already exists in the project");
		throw error;
	}
	const [row] = await mountQuery(db).where(eq(mounts.id, id)).limit(1).execute();
	return mapMount(row);
};

export const listMounts = async (projectId: string): Promise<Mount[]> => {
	const db = await getDb();
	const rows = await mountQuery(db).where(eq(mounts.projectId, projectId)).orderBy(desc(mounts.createdAt)).execute();
	return rows.map(mapMount);
};

export const listMountsForDeploy = async (projectId: string, environmentId?: string | null): Promise<Mount[]> => {
	const db = await getDb();
	const scope = environmentId
		? or(isNull(mounts.environmentId), eq(mounts.environmentId, environmentId))
		: isNull(mounts.environmentId);
	const rows = await mountQuery(db)
		.where(and(eq(mounts.projectId, projectId), scope))
		.orderBy(desc(mounts.createdAt))
		.execute();
	return rows.map(mapMount);
};

export const getMountById = async (id: string): Promise<Mount | null> => {
	const db = await getDb();
	const [row] = await mountQuery(db).where(eq(mounts.id, id)).limit(1).execute();
	return row ? mapMount(row) : null;
};

export const updateMount = async (id: string, patch: UpdateMountInput): Promise<Mount | null> => {
	const existing = await getMountById(id);
	if (!existing) return null;

	const updates: Record<string, unknown> = { updatedAt: now() };
	if (patch.name !== undefined) {
		const name = patch.name.trim();
		if (!name) throw new MountValidationError("name cannot be empty");
		updates.name = name;
	}
	if (patch.targetPath !== undefined) {
		const targetPath = patch.targetPath.trim();
		if (!targetPath) throw new MountValidationError("targetPath cannot be empty");
		assertAbsolutePath(targetPath, "targetPath");
		updates.targetPath = targetPath;
	}
	if (patch.hostPath !== undefined) {
		if (existing.type !== "bind") throw new MountValidationError("hostPath can only be set on bind mounts");
		const hostPath = patch.hostPath?.trim() ?? "";
		if (!hostPath) throw new MountValidationError("hostPath is required for bind mounts");
		assertAbsolutePath(hostPath, "hostPath");
		await assertAllowlisted(hostPath);
		updates.hostPath = hostPath;
	}
	if (patch.content !== undefined) {
		if (existing.type !== "file") throw new MountValidationError("content can only be set on file mounts");
		const content = patch.content ?? "";
		if (!content) throw new MountValidationError("content is required for file mounts");
		updates.content = content;
	}
	if (patch.environmentId !== undefined) {
		const environmentId = patch.environmentId ?? null;
		if (environmentId) await assertEnvironment(existing.projectId, environmentId);
		updates.environmentId = environmentId;
	}

	const db = await getDb();
	try {
		await db.update(mounts).set(updates).where(eq(mounts.id, id)).execute();
	} catch (error) {
		if (isUniqueViolation(error))
			throw new MountValidationError("A mount with this name already exists in the project");
		throw error;
	}
	return getMountById(id);
};

export const deleteMount = async (id: string): Promise<boolean> => {
	const db = await getDb();
	return getRowsAffected(await db.delete(mounts).where(eq(mounts.id, id)).execute()) > 0;
};
