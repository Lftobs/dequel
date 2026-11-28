ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "git_clone_mode" text DEFAULT 'shallow' NOT NULL;
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "git_submodules" boolean DEFAULT false NOT NULL;
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "git_lfs" boolean DEFAULT false NOT NULL;
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "watch_paths" text[] DEFAULT '{}' NOT NULL;
