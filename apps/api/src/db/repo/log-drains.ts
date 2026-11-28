import { randomUUID } from "node:crypto";
import { and, desc, eq, getTableColumns, notInArray } from "drizzle-orm";
import type {
	CreateLogDrainInput,
	LogDrain,
	LogDrainDelivery,
	LogDrainDeliveryStatus,
	UpdateLogDrainInput,
} from "../../types";
import { config } from "../../utils/config";
import { decryptValue, encryptValue } from "../../utils/crypto";
import { getDb } from "../db-provider";
import { environments, logDrainDeliveries, logDrains } from "../schema";
import { formatTimestamp, getRowsAffected, isUniqueViolation, now } from "./helpers";

const MAX_DELIVERY_HISTORY = 100;
const MIN_BATCH_SECONDS = 5;
const MAX_BATCH_SECONDS = 300;
const RESERVED_HEADER_KEYS = new Set(["content-type", "x-dequel-signature"]);
const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/;

export class LogDrainValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "LogDrainValidationError";
	}
}

const drainSelection = {
	...getTableColumns(logDrains),
	environmentName: environments.name,
	environmentSlug: environments.slug,
};

type DrainRow = typeof logDrains.$inferSelect & {
	environmentName?: string | null;
	environmentSlug?: string | null;
};

const mapDrain = (row: DrainRow): LogDrain => ({
	id: row.id,
	projectId: row.projectId,
	environmentId: row.environmentId,
	environmentName: row.environmentName ?? null,
	environmentSlug: row.environmentSlug ?? null,
	name: row.name,
	url: row.url,
	hasSecret: !!(row.secretEncrypted && row.secretIv && row.secretTag),
	extraHeaders: (row.extraHeaders as Record<string, string>) ?? {},
	enabled: Boolean(row.enabled),
	batchSeconds: row.batchSeconds,
	lastCursor: row.lastCursor ?? null,
	createdAt: formatTimestamp(row.createdAt),
	updatedAt: formatTimestamp(row.updatedAt),
});

const mapDelivery = (row: typeof logDrainDeliveries.$inferSelect): LogDrainDelivery => ({
	id: row.id,
	drainId: row.drainId,
	status: row.status as LogDrainDeliveryStatus,
	lines: row.lines,
	attempts: row.attempts,
	lastError: row.lastError ?? null,
	responseStatus: row.responseStatus ?? null,
	createdAt: formatTimestamp(row.createdAt),
});

const drainQuery = (db: Awaited<ReturnType<typeof getDb>>) =>
	db.select(drainSelection).from(logDrains).leftJoin(environments, eq(logDrains.environmentId, environments.id));

const assertName = (value: string | undefined): string => {
	const name = value?.trim();
	if (!name) throw new LogDrainValidationError("name is required");
	return name;
};

const assertUrl = (value: string | undefined): string => {
	const url = value?.trim();
	if (!url) throw new LogDrainValidationError("url is required");
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new LogDrainValidationError("url must be a valid https endpoint");
	}
	if (parsed.protocol !== "https:") throw new LogDrainValidationError("url must be a valid https endpoint");
	return url;
};

const assertBatchSeconds = (value: number | undefined, fallback: number): number => {
	if (value === undefined) return fallback;
	if (!Number.isInteger(value) || value < MIN_BATCH_SECONDS || value > MAX_BATCH_SECONDS)
		throw new LogDrainValidationError(
			`batch_seconds must be an integer between ${MIN_BATCH_SECONDS} and ${MAX_BATCH_SECONDS}`,
		);
	return value;
};

const assertExtraHeaders = (value: Record<string, string> | undefined): Record<string, string> => {
	if (!value) return {};
	const headers: Record<string, string> = {};
	for (const [rawKey, rawVal] of Object.entries(value)) {
		const key = String(rawKey).trim();
		if (!key || !HEADER_NAME_PATTERN.test(key))
			throw new LogDrainValidationError(`extra header "${String(rawKey)}" is not a valid header name`);
		if (RESERVED_HEADER_KEYS.has(key.toLowerCase()))
			throw new LogDrainValidationError(`extra header "${key}" is reserved`);
		headers[key] = String(rawVal);
	}
	return headers;
};

const assertEnvironment = async (projectId: string, environmentId: string | null): Promise<string | null> => {
	if (!environmentId) return null;
	const db = await getDb();
	const [env] = await db
		.select({ id: environments.id })
		.from(environments)
		.where(and(eq(environments.id, environmentId), eq(environments.projectId, projectId)))
		.execute();
	if (!env) throw new LogDrainValidationError("Environment does not belong to this project");
	return environmentId;
};

export const createLogDrain = async (projectId: string, input: CreateLogDrainInput): Promise<LogDrain> => {
	const name = assertName(input.name);
	const url = assertUrl(input.url);
	const extraHeaders = assertExtraHeaders(input.extraHeaders);
	const batchSeconds = assertBatchSeconds(input.batchSeconds, 10);
	const environmentId = await assertEnvironment(projectId, input.environmentId ?? null);
	const encrypted = input.secret ? encryptValue(input.secret, config.envEncryptionKey) : null;

	const db = await getDb();
	const id = randomUUID();
	const timestamp = now();
	try {
		await db
			.insert(logDrains)
			.values({
				id,
				projectId,
				environmentId,
				name,
				url,
				secretEncrypted: encrypted?.encrypted ?? null,
				secretIv: encrypted?.iv ?? null,
				secretTag: encrypted?.tag ?? null,
				extraHeaders,
				enabled: input.enabled ?? true,
				batchSeconds,
				createdAt: timestamp,
				updatedAt: timestamp,
			})
			.execute();
	} catch (error) {
		if (isUniqueViolation(error))
			throw new LogDrainValidationError("A drain with this name already exists in the project");
		throw error;
	}
	const [row] = await drainQuery(db).where(eq(logDrains.id, id)).limit(1).execute();
	return mapDrain(row);
};

export const listLogDrains = async (projectId: string): Promise<LogDrain[]> => {
	const db = await getDb();
	const rows = await drainQuery(db)
		.where(eq(logDrains.projectId, projectId))
		.orderBy(desc(logDrains.createdAt))
		.execute();
	return rows.map(mapDrain);
};

export const listEnabledLogDrains = async (): Promise<LogDrain[]> => {
	const db = await getDb();
	const rows = await drainQuery(db).where(eq(logDrains.enabled, true)).execute();
	return rows.map(mapDrain);
};

export const getLogDrainById = async (id: string): Promise<LogDrain | null> => {
	const db = await getDb();
	const [row] = await drainQuery(db).where(eq(logDrains.id, id)).limit(1).execute();
	return row ? mapDrain(row) : null;
};

export const getLogDrainSecret = async (id: string): Promise<string | null> => {
	const db = await getDb();
	const [row] = await db.select().from(logDrains).where(eq(logDrains.id, id)).limit(1).execute();
	if (!row?.secretEncrypted || !row.secretIv || !row.secretTag) return null;
	return decryptValue(row.secretEncrypted, row.secretIv, row.secretTag, config.envEncryptionKey);
};

export const updateLogDrain = async (id: string, patch: UpdateLogDrainInput): Promise<LogDrain | null> => {
	const existing = await getLogDrainById(id);
	if (!existing) return null;

	const updates: Record<string, unknown> = { updatedAt: now() };
	if (patch.name !== undefined) updates.name = assertName(patch.name);
	if (patch.url !== undefined) updates.url = assertUrl(patch.url);
	if (patch.extraHeaders !== undefined) updates.extraHeaders = assertExtraHeaders(patch.extraHeaders);
	if (patch.batchSeconds !== undefined)
		updates.batchSeconds = assertBatchSeconds(patch.batchSeconds, existing.batchSeconds);
	if (patch.enabled !== undefined) updates.enabled = Boolean(patch.enabled);
	if (patch.secret !== undefined) {
		const encrypted = patch.secret ? encryptValue(patch.secret, config.envEncryptionKey) : null;
		updates.secretEncrypted = encrypted?.encrypted ?? null;
		updates.secretIv = encrypted?.iv ?? null;
		updates.secretTag = encrypted?.tag ?? null;
	}

	const db = await getDb();
	try {
		await db.update(logDrains).set(updates).where(eq(logDrains.id, id)).execute();
	} catch (error) {
		if (isUniqueViolation(error))
			throw new LogDrainValidationError("A drain with this name already exists in the project");
		throw error;
	}
	return getLogDrainById(id);
};

export const deleteLogDrain = async (id: string): Promise<boolean> => {
	const db = await getDb();
	return getRowsAffected(await db.delete(logDrains).where(eq(logDrains.id, id)).execute()) > 0;
};

export const updateLogDrainCursor = async (id: string, cursor: string): Promise<void> => {
	const db = await getDb();
	await db.update(logDrains).set({ lastCursor: cursor, updatedAt: now() }).where(eq(logDrains.id, id)).execute();
};

export const recordLogDrainDelivery = async (
	drainId: string,
	outcome: {
		status: LogDrainDeliveryStatus;
		lines: number;
		attempts: number;
		lastError?: string | null;
		responseStatus?: number | null;
	},
): Promise<LogDrainDelivery> => {
	const db = await getDb();
	const id = randomUUID();
	await db
		.insert(logDrainDeliveries)
		.values({
			id,
			drainId,
			status: outcome.status,
			lines: outcome.lines,
			attempts: outcome.attempts,
			lastError: outcome.lastError ?? null,
			responseStatus: outcome.responseStatus ?? null,
			createdAt: now(),
		})
		.execute();

	const keep = await db
		.select({ id: logDrainDeliveries.id })
		.from(logDrainDeliveries)
		.where(eq(logDrainDeliveries.drainId, drainId))
		.orderBy(desc(logDrainDeliveries.createdAt))
		.limit(MAX_DELIVERY_HISTORY)
		.execute();
	await db
		.delete(logDrainDeliveries)
		.where(
			and(
				eq(logDrainDeliveries.drainId, drainId),
				notInArray(
					logDrainDeliveries.id,
					keep.map((row) => row.id),
				),
			),
		)
		.execute();

	const [row] = await db.select().from(logDrainDeliveries).where(eq(logDrainDeliveries.id, id)).limit(1).execute();
	return mapDelivery(row);
};

export const listLogDrainDeliveries = async (drainId: string, limit = 50): Promise<LogDrainDelivery[]> => {
	const db = await getDb();
	const rows = await db
		.select()
		.from(logDrainDeliveries)
		.where(eq(logDrainDeliveries.drainId, drainId))
		.orderBy(desc(logDrainDeliveries.createdAt))
		.limit(limit)
		.execute();
	return rows.map(mapDelivery);
};
