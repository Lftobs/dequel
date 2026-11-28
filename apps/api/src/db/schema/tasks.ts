import { boolean, foreignKey, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { environments } from "./environments";
import { projects } from "./projects";

export const scheduledTasks = pgTable(
	"scheduled_tasks",
	{
		id: text().primaryKey(),
		projectId: text("project_id").notNull(),
		environmentId: text("environment_id"),
		name: text().notNull(),
		command: text().notNull(),
		cron: text().notNull().default("* * * * *"),
		overlap: text().notNull().default("skip"),
		enabled: boolean().notNull().default(true),
		retentionRuns: integer("retention_runs").notNull().default(50),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		foreignKey({ columns: [table.projectId], foreignColumns: [projects.id], onDelete: "cascade" }),
		foreignKey({ columns: [table.environmentId], foreignColumns: [environments.id], onDelete: "cascade" }),
		index("idx_scheduled_tasks_project").on(table.projectId),
	],
);

export const taskRuns = pgTable(
	"task_runs",
	{
		id: text().primaryKey(),
		taskId: text("task_id").notNull(),
		status: text().notNull().default("running"),
		trigger: text().notNull().default("schedule"),
		output: text(),
		exitCode: integer("exit_code"),
		containerName: text("container_name"),
		startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
	},
	(table) => [
		foreignKey({ columns: [table.taskId], foreignColumns: [scheduledTasks.id], onDelete: "cascade" }),
		index("idx_task_runs_task_started").on(table.taskId, table.startedAt),
	],
);
