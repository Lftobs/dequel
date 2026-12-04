import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { DatabaseImport } from "../../types";
import { getDb } from "../db-provider";
import { databaseImports } from "../schema";
import { now } from "./helpers";

const mapImport = (row: typeof databaseImports.$inferSelect): DatabaseImport => ({
	id: row.id,
	databaseId: row.databaseId,
	sourceType: row.sourceType as DatabaseImport["sourceType"],
	filename: row.filename ?? null,
	sizeBytes: row.sizeBytes ?? null,
	status: row.status as DatabaseImport["status"],
	error: row.error ?? null,
	createdAt: row.createdAt,
	completedAt: row.completedAt ?? null,
});

export interface CreateDatabaseImportInput {
	databaseId: string;
	sourceType: DatabaseImport["sourceType"];
	filename?: string | null;
	sizeBytes?: number | null;
}

export const createDatabaseImport = async (input: CreateDatabaseImportInput): Promise<DatabaseImport> => {
	const id = randomUUID();
	const db = await getDb();
	await db
		.insert(databaseImports)
		.values({
			id,
			databaseId: input.databaseId,
			sourceType: input.sourceType,
			filename: input.filename ?? null,
			sizeBytes: input.sizeBytes ?? null,
			status: "pending",
			createdAt: now(),
		})
		.execute();
	const [row] = await db.select().from(databaseImports).where(eq(databaseImports.id, id)).execute();
	return mapImport(row);
};

export const updateDatabaseImport = async (
	id: string,
	updates: { status?: DatabaseImport["status"]; sizeBytes?: number | null; error?: string | null },
): Promise<void> => {
	const db = await getDb();
	const patch: Record<string, unknown> = {};
	if (updates.status) patch.status = updates.status;
	if (updates.sizeBytes !== undefined) patch.sizeBytes = updates.sizeBytes;
	if (updates.error !== undefined) patch.error = updates.error;
	if (updates.status === "completed" || updates.status === "failed") patch.completedAt = now();
	await db.update(databaseImports).set(patch).where(eq(databaseImports.id, id)).execute();
};

export const listDatabaseImports = async (databaseId: string): Promise<DatabaseImport[]> => {
	const db = await getDb();
	const rows = await db
		.select()
		.from(databaseImports)
		.where(eq(databaseImports.databaseId, databaseId))
		.orderBy(desc(databaseImports.createdAt))
		.limit(50)
		.execute();
	return rows.map(mapImport);
};

export const getDatabaseImport = async (id: string): Promise<DatabaseImport | null> => {
	const db = await getDb();
	const [row] = await db.select().from(databaseImports).where(eq(databaseImports.id, id)).execute();
	return row ? mapImport(row) : null;
};
