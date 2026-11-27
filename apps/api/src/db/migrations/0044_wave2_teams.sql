CREATE TABLE IF NOT EXISTS "users" (
	"id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"display_name" text,
	"email" text,
	"password_hash" text,
	"auth_provider" text DEFAULT 'pam' NOT NULL,
	"instance_role" text DEFAULT 'member' NOT NULL,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_users_username_lower" ON "users" (LOWER("username"));

CREATE TABLE IF NOT EXISTS "teams" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_teams_slug" ON "teams" ("slug");

CREATE TABLE IF NOT EXISTS "team_members" (
	"id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_team_members_team_user" ON "team_members" ("team_id", "user_id");

ALTER TABLE "team_members" DROP CONSTRAINT IF EXISTS "team_members_team_id_teams_id_fk";
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_id_teams_id_fk"
	FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE;

ALTER TABLE "team_members" DROP CONSTRAINT IF EXISTS "team_members_user_id_users_id_fk";
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_user_id_users_id_fk"
	FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS "team_invitations" (
	"id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"email" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"token_hash" text NOT NULL,
	"invited_by" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_team_invitations_token_hash" ON "team_invitations" ("token_hash");

ALTER TABLE "team_invitations" DROP CONSTRAINT IF EXISTS "team_invitations_team_id_teams_id_fk";
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_team_id_teams_id_fk"
	FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE;

ALTER TABLE "team_invitations" DROP CONSTRAINT IF EXISTS "team_invitations_invited_by_users_id_fk";
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_invited_by_users_id_fk"
	FOREIGN KEY ("invited_by") REFERENCES "users"("id") ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS "resource_access" (
	"id" text PRIMARY KEY NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'viewer' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_resource_access_unique" ON "resource_access" ("resource_type", "resource_id", "user_id");

ALTER TABLE "resource_access" DROP CONSTRAINT IF EXISTS "resource_access_user_id_users_id_fk";
ALTER TABLE "resource_access" ADD CONSTRAINT "resource_access_user_id_users_id_fk"
	FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;

ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "owner_user_id" text;
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "team_id" text;

ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "projects_owner_user_id_users_id_fk";
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_user_id_users_id_fk"
	FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE SET NULL;

ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "projects_team_id_teams_id_fk";
ALTER TABLE "projects" ADD CONSTRAINT "projects_team_id_teams_id_fk"
	FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE SET NULL;
