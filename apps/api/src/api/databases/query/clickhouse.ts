import type { Database, Server } from "../../../types";
import { dockerExec } from "../../../utils/docker-run";
import { parseTsvRows, type TableInfo } from "./shared";

const clientArgs = (dbRecord: Database): string[] => [
	"clickhouse-client",
	"--user",
	dbRecord.username,
	"--password",
	dbRecord.password,
	"--database",
	dbRecord.databaseName,
];

export const clickhouseTables = async (dbRecord: Database, server: Server | null): Promise<TableInfo[]> => {
	const res = await dockerExec(
		dbRecord.containerName!,
		[...clientArgs(dbRecord), "-q", "SHOW TABLES FORMAT TabSeparatedWithNames"],
		server,
	);
	if (res.code !== 0) return [];
	const lines = res.stdout
		.split("\n")
		.map((l) => l.trim())
		.filter(Boolean);
	return lines.slice(1).map((name) => ({ name, type: "table" }));
};

export const clickhouseQuery = async (dbRecord: Database, server: Server | null, query: string, startTime: number) => {
	const res = await dockerExec(
		dbRecord.containerName!,
		[...clientArgs(dbRecord), "--format", "TabSeparatedWithNames", "-q", query],
		server,
	);
	const executionTimeMs = Date.now() - startTime;

	if (res.code !== 0) {
		throw new Error(res.stderr || res.stdout || "Execution failed");
	}

	const lines = res.stdout.split("\n").filter((line) => line.length > 0);
	if (lines.length === 0) {
		return { rows: [], columns: [], executionTimeMs, rawOutput: res.stdout };
	}

	const { columns, rows } = parseTsvRows(lines);
	return { rows, columns, affectedRows: rows.length, executionTimeMs, rawOutput: res.stdout };
};
