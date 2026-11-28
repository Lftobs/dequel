CREATE TABLE IF NOT EXISTS "log_drains" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"environment_id" text,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"secret_encrypted" text,
	"secret_iv" text,
	"secret_tag" text,
	"extra_headers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"batch_seconds" integer DEFAULT 10 NOT NULL,
	"last_cursor" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_log_drains_project" ON "log_drains" ("project_id");

CREATE UNIQUE INDEX IF NOT EXISTS "idx_log_drains_project_name" ON "log_drains" ("project_id", "name");

ALTER TABLE "log_drains" DROP CONSTRAINT IF EXISTS "log_drains_project_id_projects_id_fk";
ALTER TABLE "log_drains" ADD CONSTRAINT "log_drains_project_id_projects_id_fk"
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE;

ALTER TABLE "log_drains" DROP CONSTRAINT IF EXISTS "log_drains_environment_id_environments_id_fk";
ALTER TABLE "log_drains" ADD CONSTRAINT "log_drains_environment_id_environments_id_fk"
	FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS "log_drain_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"drain_id" text NOT NULL,
	"status" text NOT NULL,
	"lines" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"response_status" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_log_drain_deliveries_drain" ON "log_drain_deliveries" ("drain_id", "created_at");

ALTER TABLE "log_drain_deliveries" DROP CONSTRAINT IF EXISTS "log_drain_deliveries_drain_id_log_drains_id_fk";
ALTER TABLE "log_drain_deliveries" ADD CONSTRAINT "log_drain_deliveries_drain_id_log_drains_id_fk"
	FOREIGN KEY ("drain_id") REFERENCES "log_drains"("id") ON DELETE CASCADE;
