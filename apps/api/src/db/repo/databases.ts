import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { CreateDatabaseInput, Database, DatabaseStatus, DatabaseType } from "../../types";
import { config } from "../../utils/config";
import { decryptValue, encryptValue } from "../../utils/crypto";
import { getDb } from "../db-provider";
import { databases } from "../schema";
import { getRowsAffected, now } from "./helpers";

export const buildConnectionString = (
	type: Database["type"],
	username: string,
	password: string,
	host: string,
	port: number,
	databaseName: string,
): string => {
	if (type === "redis" || type === "dragonfly" || type === "keydb") {
		return password ? `redis://:${password}@${host}:${port}` : `redis://${host}:${port}`;
	}
	if (type === "mongodb") {
		const auth = password ? `${username}:${password}@` : "";
		return `mongodb://${auth}${host}:${port}/${databaseName}?authSource=admin`;
	}
	if (type === "mysql") {
		const auth = password ? `${username}:${password}@` : `${username}@`;
		return `mysql://${auth}${host}:${port}/${databaseName}`;
	}
	if (type === "mariadb") {
		const auth = password ? `${username}:${password}@` : `${username}@`;
		return `mariadb://${auth}${host}:${port}/${databaseName}`;
	}
	if (type === "clickhouse") {
		const auth = password ? `${username}:${password}@` : `${username}@`;
		return `clickhouse://${auth}${host}:${port}/${databaseName}`;
	}
	const auth = password ? `${username}:${password}@` : `${username}@`;
	return `postgresql://${auth}${host}:${port}/${databaseName}`;
};

const mapDatabase = (row: typeof databases.$inferSelect): Database => {
	const password = (() => {
		if (row.passwordEncrypted && row.passwordIv && row.passwordTag) {
			try {
				return decryptValue(row.passwordEncrypted, row.passwordIv, row.passwordTag, config.envEncryptionKey);
			} catch {
				return row.password ?? "";
			}
		}
		return row.password ?? "";
	})();

	return {
		id: row.id,
		projectId: row.projectId ?? null,
		serverId: row.serverId ?? null,
		name: row.name,
		type: row.type as Database["type"],
		version: row.version,
		databaseName: row.databaseName,
		username: row.username,
		password,
		internalHost: row.internalHost,
		internalPort: row.internalPort,
		cpuLimit: row.cpuLimit,
		memoryLimitMb: row.memoryLimitMb,
		storageLimitMb: row.storageLimitMb,
		storageUsedMb: row.storageUsedMb,
		publicAccess: Boolean(row.publicAccess),
		allowPublicAccessFromAnywhere: Boolean(row.allowPublicAccessFromAnywhere),
		allowedCidrs: Array.isArray(row.allowedCidrs)
			? row.allowedCidrs
			: (() => {
					try {
						return JSON.parse(row.allowedCidrs || "[]");
					} catch {
						return [];
					}
				})(),
		externalPort: row.externalPort,
		proxyContainerName: row.proxyContainerName,
		volumeName: row.volumeName,
		connectionString: password
			? buildConnectionString(
					row.type as Database["type"],
					row.username,
					password,
					row.internalHost,
					row.internalPort,
					row.databaseName,
				)
			: row.connectionString,
		status: row.status as DatabaseStatus,
		containerName: row.containerName,
		backupEnabled: Boolean(row.backupEnabled),
		backupSchedule: row.backupSchedule ?? "0 */6 * * *",
		backupRetention: row.backupRetention ?? 7,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
};

export const internalPortFor = (type: DatabaseType): number => {
	if (type === "redis" || type === "dragonfly" || type === "keydb") return 6379;
	if (type === "mongodb") return 27017;
	if (type === "mysql" || type === "mariadb") return 3306;
	if (type === "clickhouse") return 9000;
	return 5432;
};

export const createDatabase = async (input: CreateDatabaseInput): Promise<Database> => {
	const id = randomUUID();
	const timestamp = now();
	const dbName = `db_${id.slice(0, 8)}`;
	const volumeName = `db-${id.slice(0, 12)}`;
	const username = `user_${id.slice(0, 8)}`;
	const password = randomUUID().replace(/-/g, "").slice(0, 24);
	const encPassword = encryptValue(password, config.envEncryptionKey);
	const internalHost = `db-${id.slice(0, 8)}`;
	const internalPort = internalPortFor(input.type);

	const storedConnStr = buildConnectionString(input.type, username, "***", internalHost, internalPort, dbName);
	const db = await getDb();
	await db
		.insert(databases)
		.values({
			id,
			projectId: input.projectId ?? null,
			serverId: input.serverId ?? null,
			name: input.name,
			type: input.type,
			version: input.version ?? null,
			databaseName: dbName,
			username,
			password: null,
			passwordEncrypted: encPassword.encrypted,
			passwordIv: encPassword.iv,
			passwordTag: encPassword.tag,
			internalHost,
			internalPort,
			cpuLimit: input.cpuLimit ?? null,
			memoryLimitMb: input.memoryLimitMb ?? null,
			storageLimitMb: input.storageLimitMb ?? null,
			storageUsedMb: 0,
			publicAccess: input.publicAccess !== false,
			allowPublicAccessFromAnywhere: input.allowPublicAccessFromAnywhere,
			allowedCidrs: input.allowedCidrs ?? [],
			externalPort: null,
			proxyContainerName: null,
			volumeName,
			connectionString: storedConnStr,
			status: "provisioning",
			backupEnabled: input.backupEnabled ?? true,
			backupSchedule: input.backupSchedule ?? "0 */6 * * *",
			backupRetention: input.backupRetention ?? 7,
			createdAt: timestamp,
			updatedAt: timestamp,
		})
		.execute();
	const [row] = await db.select().from(databases).where(eq(databases.id, id)).execute();
	return mapDatabase(row);
};

export const listAllDatabases = async (): Promise<Database[]> => {
	const db = await getDb();
	const rows = await db.select().from(databases).orderBy(desc(databases.createdAt)).execute();
	return rows.map(mapDatabase);
};

export const listDatabases = async (projectId: string): Promise<Database[]> => {
	const db = await getDb();
	const rows = await db
		.select()
		.from(databases)
		.where(eq(databases.projectId, projectId))
		.orderBy(desc(databases.createdAt))
		.execute();
	return rows.map(mapDatabase);
};

export const getDatabaseById = async (id: string): Promise<Database | null> => {
	const db = await getDb();
	const [row] = await db.select().from(databases).where(eq(databases.id, id)).execute();
	return row ? mapDatabase(row) : null;
};

export const updateDatabaseStatus = async (
	id: string,
	status: DatabaseStatus,
	containerName?: string,
): Promise<void> => {
	const db = await getDb();
	const updates: Record<string, unknown> = { status, updatedAt: now() };
	if (containerName !== undefined) updates.containerName = containerName;
	await db.update(databases).set(updates).where(eq(databases.id, id)).execute();
};

export const updateDatabaseRuntime = async (
	id: string,
	updates: {
		externalPort?: number | null;
		proxyContainerName?: string | null;
		storageUsedMb?: number;
		status?: DatabaseStatus;
	},
): Promise<void> => {
	const db = await getDb();
	await db
		.update(databases)
		.set({ ...updates, updatedAt: now() })
		.where(eq(databases.id, id))
		.execute();
};

export const updateDatabaseSettings = async (
	id: string,
	updates: {
		name?: string;
		cpuLimit?: number | null;
		memoryLimitMb?: number | null;
		storageLimitMb?: number | null;
		publicAccess?: boolean;
		allowPublicAccessFromAnywhere?: boolean;
		allowedCidrs?: string[];
		backupEnabled?: boolean;
		backupSchedule?: string;
		backupRetention?: number;
	},
): Promise<Database | null> => {
	const db = await getDb();
	await db
		.update(databases)
		.set({ ...updates, updatedAt: now() })
		.where(eq(databases.id, id))
		.execute();
	return getDatabaseById(id);
};

export const deleteDatabase = async (id: string): Promise<boolean> => {
	const db = await getDb();
	return getRowsAffected(await db.delete(databases).where(eq(databases.id, id)).execute()) > 0;
};
