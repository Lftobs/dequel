ALTER TABLE "deployments" DROP COLUMN IF EXISTS "environment";
ALTER TABLE "environment_variables" DROP COLUMN IF EXISTS "environment";

DROP INDEX IF EXISTS "idx_env_vars_project";
CREATE INDEX IF NOT EXISTS "idx_env_vars_project" ON "environment_variables" ("project_id", "environment_id");
