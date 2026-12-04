import type { Readable } from "node:stream";
import { dockerExec, dockerExecStream, dockerExecWithStdin } from "../../utils/docker-run";
import type { BackupAdapter, BackupContext } from "../adapter";

const clientBase = (ctx: BackupContext, withDatabase = false): string[] => [
	"--user",
	ctx.target.credentials.username,
	"--password",
	ctx.target.credentials.password,
	...(withDatabase ? ["--database", ctx.target.databaseName] : []),
];

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

export const buildClickhouseDumpScript = (ctx: BackupContext): string => {
	const user = shellQuote(ctx.target.credentials.username);
	const password = shellQuote(ctx.target.credentials.password);
	const database = shellQuote(ctx.target.databaseName);
	return [
		`u=${user}; p=${password}; d=${database}`,
		'tables=$(clickhouse-client --user "$u" --password "$p" --query "SHOW TABLES FROM $d")',
		"for t in $tables; do",
		'  echo "DROP TABLE IF EXISTS \\"$d\\".\\"$t\\";"',
		'  clickhouse-client --user "$u" --password "$p" --query "SHOW CREATE TABLE \\"$d\\".\\"$t\\"" --format TSVRaw',
		'  echo ";"',
		'  clickhouse-client --user "$u" --password "$p" --query "SELECT * FROM \\"$d\\".\\"$t\\" FORMAT SQLINSERT" | sed "s/^INSERT INTO table /INSERT INTO \\"$d\\".\\"$t\\" /"',
		"done",
	].join("\n");
};

const ENGINE_READY_TIMEOUT_MS = 120_000;

export const clickhouseAdapter: BackupAdapter = {
	engine: "clickhouse",

	async prepare(ctx: BackupContext): Promise<void> {
		const deadline = Date.now() + ENGINE_READY_TIMEOUT_MS;
		let lastError = "";
		while (Date.now() < deadline) {
			const result = await dockerExec(
				ctx.target.containerName,
				[
					"clickhouse-client",
					...clientBase(ctx),
					"-q",
					`CREATE DATABASE IF NOT EXISTS "${ctx.target.databaseName.replace(/"/g, '\\"')}"`,
				],
				ctx.server,
			).catch((err) => ({ code: 1, stdout: "", stderr: err instanceof Error ? err.message : String(err) }));
			if (result.code === 0) return;
			lastError = result.stderr || result.stdout;
			await new Promise((resolve) => setTimeout(resolve, 2000));
		}
		throw new Error(lastError || "ClickHouse engine did not become ready for provisioning");
	},

	async dump(ctx: BackupContext): Promise<Readable> {
		return dockerExecStream(ctx.target.containerName, ["sh", "-c", buildClickhouseDumpScript(ctx)], ctx.server);
	},

	async restore(ctx: BackupContext, data: Readable): Promise<void> {
		const result = await dockerExecWithStdin(
			ctx.target.containerName,
			["clickhouse-client", ...clientBase(ctx, true), "--multiquery"],
			data,
			ctx.server,
		);
		if (result.code !== 0) throw new Error(result.stderr || result.stdout || "ClickHouse restore failed");
	},

	async importDump(ctx: BackupContext, data: Readable): Promise<void> {
		const result = await dockerExecWithStdin(
			ctx.target.containerName,
			["clickhouse-client", ...clientBase(ctx, true), "--multiquery"],
			data,
			ctx.server,
		);
		if (result.code !== 0) throw new Error(result.stderr || result.stdout || "ClickHouse import failed");
	},

	async ping(ctx: BackupContext): Promise<boolean> {
		try {
			const result = await dockerExec(
				ctx.target.containerName,
				["clickhouse-client", ...clientBase(ctx), "-q", "SELECT 1"],
				ctx.server,
			);
			return result.code === 0;
		} catch {
			return false;
		}
	},
};
