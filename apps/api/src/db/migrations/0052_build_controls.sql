ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "build_args" jsonb DEFAULT '{}'::jsonb NOT NULL;
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "build_cache_policy" text DEFAULT 'default' NOT NULL;
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "add_hosts" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "custom_run_options" jsonb DEFAULT '[]'::jsonb NOT NULL;
