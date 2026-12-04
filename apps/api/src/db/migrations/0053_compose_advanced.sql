ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "compose_mode" text DEFAULT 'managed' NOT NULL;
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "compose_networks" jsonb DEFAULT '[]'::jsonb NOT NULL;
