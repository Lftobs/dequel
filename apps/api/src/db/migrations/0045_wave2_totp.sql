ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_secret_encrypted" text;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_secret_iv" text;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_secret_tag" text;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_enabled_at" timestamp with time zone;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "recovery_codes" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_last_used_step" integer;
