CREATE TABLE IF NOT EXISTS "scheduled_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"environment_id" text,
	"name" text NOT NULL,
	"command" text NOT NULL,
	"cron" text NOT NULL DEFAULT '* * * * *',
	"overlap" text NOT NULL DEFAULT 'skip',
	"enabled" boolean DEFAULT true NOT NULL,
	"retention_runs" integer DEFAULT 50 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_scheduled_tasks_project" ON "scheduled_tasks" ("project_id");

ALTER TABLE "scheduled_tasks" DROP CONSTRAINT IF EXISTS "scheduled_tasks_project_id_projects_id_fk";
ALTER TABLE "scheduled_tasks" ADD CONSTRAINT "scheduled_tasks_project_id_projects_id_fk"
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE;

ALTER TABLE "scheduled_tasks" DROP CONSTRAINT IF EXISTS "scheduled_tasks_environment_id_environments_id_fk";
ALTER TABLE "scheduled_tasks" ADD CONSTRAINT "scheduled_tasks_environment_id_environments_id_fk"
	FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS "task_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"trigger" text DEFAULT 'schedule' NOT NULL,
	"output" text,
	"exit_code" integer,
	"container_name" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "idx_task_runs_task_started" ON "task_runs" ("task_id", "started_at");

ALTER TABLE "task_runs" DROP CONSTRAINT IF EXISTS "task_runs_task_id_scheduled_tasks_id_fk";
ALTER TABLE "task_runs" ADD CONSTRAINT "task_runs_task_id_scheduled_tasks_id_fk"
	FOREIGN KEY ("task_id") REFERENCES "scheduled_tasks"("id") ON DELETE CASCADE;
