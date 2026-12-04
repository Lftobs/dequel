CREATE TABLE IF NOT EXISTS "mounts" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"environment_id" text,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"host_path" text,
	"content" text,
	"target_path" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_mounts_project" ON "mounts" ("project_id");

CREATE UNIQUE INDEX IF NOT EXISTS "idx_mounts_project_name" ON "mounts" ("project_id", "name");

ALTER TABLE "mounts" DROP CONSTRAINT IF EXISTS "mounts_project_id_projects_id_fk";
ALTER TABLE "mounts" ADD CONSTRAINT "mounts_project_id_projects_id_fk"
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE;

ALTER TABLE "mounts" DROP CONSTRAINT IF EXISTS "mounts_environment_id_environments_id_fk";
ALTER TABLE "mounts" ADD CONSTRAINT "mounts_environment_id_environments_id_fk"
	FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE CASCADE;

ALTER TABLE "platform_settings" ADD COLUMN IF NOT EXISTS "bind_mount_allowlist" text[] DEFAULT '{}' NOT NULL;
