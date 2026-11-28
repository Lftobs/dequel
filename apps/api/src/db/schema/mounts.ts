import { foreignKey, index, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { environments } from "./environments";
import { projects } from "./projects";

export const mounts = pgTable(
	"mounts",
	{
		id: text().primaryKey(),
		projectId: text("project_id").notNull(),
		environmentId: text("environment_id"),
		type: text().notNull(),
		name: text().notNull(),
		hostPath: text("host_path"),
		content: text(),
		targetPath: text("target_path").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		foreignKey({ columns: [table.projectId], foreignColumns: [projects.id], onDelete: "cascade" }),
		foreignKey({ columns: [table.environmentId], foreignColumns: [environments.id], onDelete: "cascade" }),
		index("idx_mounts_project").on(table.projectId),
		uniqueIndex("idx_mounts_project_name").on(table.projectId, table.name),
	],
);
