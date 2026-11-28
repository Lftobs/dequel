import { boolean, foreignKey, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { environments } from "./environments";
import { projects } from "./projects";

export const logDrains = pgTable(
	"log_drains",
	{
		id: text().primaryKey(),
		projectId: text("project_id").notNull(),
		environmentId: text("environment_id"),
		name: text().notNull(),
		url: text().notNull(),
		secretEncrypted: text("secret_encrypted"),
		secretIv: text("secret_iv"),
		secretTag: text("secret_tag"),
		extraHeaders: jsonb("extra_headers").$type<Record<string, string>>().notNull().default({}),
		enabled: boolean().notNull().default(true),
		batchSeconds: integer("batch_seconds").notNull().default(10),
		lastCursor: text("last_cursor"),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		foreignKey({ columns: [table.projectId], foreignColumns: [projects.id], onDelete: "cascade" }),
		foreignKey({ columns: [table.environmentId], foreignColumns: [environments.id], onDelete: "cascade" }),
		index("idx_log_drains_project").on(table.projectId),
		uniqueIndex("idx_log_drains_project_name").on(table.projectId, table.name),
	],
);

export const logDrainDeliveries = pgTable(
	"log_drain_deliveries",
	{
		id: text().primaryKey(),
		drainId: text("drain_id").notNull(),
		status: text().notNull(),
		lines: integer().notNull().default(0),
		attempts: integer().notNull().default(0),
		lastError: text("last_error"),
		responseStatus: integer("response_status"),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		foreignKey({ columns: [table.drainId], foreignColumns: [logDrains.id], onDelete: "cascade" }),
		index("idx_log_drain_deliveries_drain").on(table.drainId, table.createdAt),
	],
);
