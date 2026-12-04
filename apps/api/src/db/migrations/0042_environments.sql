CREATE TABLE IF NOT EXISTS "environments" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"branch" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_environments_project_slug" ON "environments" ("project_id", "slug");

ALTER TABLE "environments" DROP CONSTRAINT IF EXISTS "environments_project_id_projects_id_fk";
ALTER TABLE "environments" ADD CONSTRAINT "environments_project_id_projects_id_fk"
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE;

INSERT INTO "environments" ("id", "project_id", "name", "slug", "created_at", "updated_at")
SELECT gen_random_uuid()::text, p."id", 'Production', 'production', now(), now()
FROM "projects" p
WHERE NOT EXISTS (
	SELECT 1 FROM "environments" e WHERE e."project_id" = p."id" AND e."slug" = 'production'
);

ALTER TABLE "deployments" ADD COLUMN IF NOT EXISTS "environment_id" text;
ALTER TABLE "environment_variables" ADD COLUMN IF NOT EXISTS "environment_id" text;
ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS "environment_id" text;
ALTER TABLE "databases" ADD COLUMN IF NOT EXISTS "environment_id" text;

UPDATE "deployments" d
SET "environment_id" = COALESCE(
	(SELECT e."id" FROM "environments" e WHERE e."project_id" = d."project_id" AND e."slug" = LOWER(NULLIF(TRIM(d."environment"), '')) LIMIT 1),
	(SELECT e."id" FROM "environments" e WHERE e."project_id" = d."project_id" AND e."slug" = 'production' LIMIT 1)
)
WHERE d."environment_id" IS NULL;

UPDATE "environment_variables" v
SET "environment_id" = COALESCE(
	(SELECT e."id" FROM "environments" e WHERE e."project_id" = v."project_id" AND e."slug" = LOWER(NULLIF(TRIM(v."environment"), '')) LIMIT 1),
	(SELECT e."id" FROM "environments" e WHERE e."project_id" = v."project_id" AND e."slug" = 'production' LIMIT 1)
)
WHERE v."environment_id" IS NULL;

UPDATE "domains" dm
SET "environment_id" = (
	SELECT e."id" FROM "environments" e WHERE e."project_id" = dm."project_id" AND e."slug" = 'production' LIMIT 1
)
WHERE dm."environment_id" IS NULL;

UPDATE "databases" db
SET "environment_id" = (
	SELECT e."id" FROM "environments" e WHERE e."project_id" = db."project_id" AND e."slug" = 'production' LIMIT 1
)
WHERE db."environment_id" IS NULL;

ALTER TABLE "environment_variables" ALTER COLUMN "environment_id" SET NOT NULL;

ALTER TABLE "deployments" DROP CONSTRAINT IF EXISTS "deployments_environment_id_environments_id_fk";
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_environment_id_environments_id_fk"
	FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE CASCADE;

ALTER TABLE "environment_variables" DROP CONSTRAINT IF EXISTS "environment_variables_environment_id_environments_id_fk";
ALTER TABLE "environment_variables" ADD CONSTRAINT "environment_variables_environment_id_environments_id_fk"
	FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE CASCADE;

ALTER TABLE "domains" DROP CONSTRAINT IF EXISTS "domains_environment_id_environments_id_fk";
ALTER TABLE "domains" ADD CONSTRAINT "domains_environment_id_environments_id_fk"
	FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE CASCADE;

ALTER TABLE "databases" DROP CONSTRAINT IF EXISTS "databases_environment_id_environments_id_fk";
ALTER TABLE "databases" ADD CONSTRAINT "databases_environment_id_environments_id_fk"
	FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE SET NULL;
