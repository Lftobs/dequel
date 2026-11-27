import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";

const MIGRATIONS_DIR = join(import.meta.dir, "../migrations");

const parseConnection = (url: string) => {
	const parsed = new URL(url);
	return {
		host: parsed.hostname,
		port: Number(parsed.port || 5432),
		user: decodeURIComponent(parsed.username),
		password: decodeURIComponent(parsed.password),
	};
};

const runnerDatabaseName = () => `dequel_runner_${process.pid}_${Date.now().toString(36)}`;

const sortedMigrationFiles = async () => {
	const entries = await readdir(MIGRATIONS_DIR);
	return entries
		.filter((name) => /^\d{4}.*\.sql$/.test(name))
		.sort((a, b) => Number(a.slice(0, 4)) - Number(b.slice(0, 4)));
};

const applyMigrationChain = async (pool: Pool) => {
	for (const file of await sortedMigrationFiles()) {
		const sql = await readFile(join(MIGRATIONS_DIR, file), "utf8");
		await pool.query(sql);
	}
};

export interface RunnerDatabase {
	pool: Pool;
	url: string;
	drop: () => Promise<void>;
}

export const createRunnerDatabase = async (
	fallbackUrl = "postgresql://dequel:dequel@localhost:5433/dequel",
): Promise<RunnerDatabase> => {
	const base = process.env.TEST_DATABASE_URL ?? fallbackUrl;
	const { host, port, user, password } = parseConnection(base);
	const databaseName = runnerDatabaseName();
	const admin = new Pool({ host, port, user, password, database: "postgres", max: 1 });
	try {
		await admin.query(`CREATE DATABASE ${databaseName}`);
	} finally {
		await admin.end();
	}
	const url = `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${databaseName}`;
	const pool = new Pool({ connectionString: url });
	try {
		await applyMigrationChain(pool);
	} catch (err) {
		await pool.end();
		const cleanup = new Pool({ host, port, user, password, database: "postgres", max: 1 });
		await cleanup.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`).catch(() => {});
		await cleanup.end();
		throw err;
	}
	return {
		pool,
		url,
		drop: async () => {
			await pool.end();
			const cleanup = new Pool({ host, port, user, password, database: "postgres", max: 1 });
			await cleanup.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`).catch(() => {});
			await cleanup.end();
		},
	};
};
