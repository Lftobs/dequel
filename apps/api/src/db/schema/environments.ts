import { foreignKey, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { projects } from "./projects";

export const environments = pgTable(
	"environments",
	{
		id: text().primaryKey(),
		projectId: text("project_id").notNull(),
		name: text().notNull(),
		slug: text().notNull(),
		branch: text(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		foreignKey({ columns: [table.projectId], foreignColumns: [projects.id], onDelete: "cascade" }),
		uniqueIndex("idx_environments_project_slug").on(table.projectId, table.slug),
	],
);
