ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "oauth_provider" text;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "oauth_subject" text;

CREATE UNIQUE INDEX IF NOT EXISTS "idx_users_oauth_link"
	ON "users" ("oauth_provider", "oauth_subject")
	WHERE "oauth_provider" IS NOT NULL AND "oauth_subject" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "oauth_providers" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"client_id" text NOT NULL,
	"client_secret_encrypted" text NOT NULL,
	"client_secret_iv" text NOT NULL,
	"client_secret_tag" text NOT NULL,
	"oidc_config" jsonb,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_oauth_providers_type_name" ON "oauth_providers" ("type", "name");
