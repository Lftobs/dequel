import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { setDbProvider } from "./db-provider";
import * as schema from "./schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://dequel:dequel@localhost:5434/dequel";

const TABLE_NAMES = [
	"agent_credentials",
	"agent_jobs",
	"agent_registration_tokens",
	"alerts",
	"api_keys",
	"audit_logs",
	"backup_storage_settings",
	"backups",
	"deployment_events",
	"deployment_logs",
	"deployments",
	"databases",
	"diag_actions",
	"diag_runs",
	"diag_stages",
	"domains",
	"environment_variables",
	"environments",
	"github_integrations",
	"llm_provider_keys",
	"platform_settings",
	"project_shared_env_links",
	"projects",
	"refresh_tokens",
	"resource_access",
	"routes",
	"scaling_policies",
	"servers",
	"shared_env_vars",
	"smtp_settings",
	"ssh_keys",
	"team_invitations",
	"team_members",
	"teams",
	"users",
	"volumes",
];

export const createTestPool = () => new Pool({ connectionString: TEST_DATABASE_URL });

export const setupTestDb = async () => {
	const pool = createTestPool();
	const db = drizzle(pool, { schema });
	setDbProvider(async () => db);
	return { db, pool };
};

export const truncateAllTables = async (pool: Pool) => {
	const tables = TABLE_NAMES.map((name) => `"${name}"`).join(", ");
	await pool.query(`TRUNCATE TABLE ${tables} CASCADE`);
};

export const teardownTestDb = async (pool: Pool) => {
	await pool.end();
};
