CREATE TABLE "database_imports" (
	"id" text PRIMARY KEY NOT NULL,
	"database_id" text NOT NULL,
	"source_type" text NOT NULL,
	"filename" text,
	"size_bytes" bigint,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "idx_database_imports_database" ON "database_imports" ("database_id");
CREATE INDEX IF NOT EXISTS "idx_database_imports_created" ON "database_imports" ("created_at");

ALTER TABLE "database_imports" DROP CONSTRAINT IF EXISTS "database_imports_database_id_databases_id_fk";
ALTER TABLE "database_imports" ADD CONSTRAINT "database_imports_database_id_databases_id_fk"
	FOREIGN KEY ("database_id") REFERENCES "databases"("id") ON DELETE CASCADE;
