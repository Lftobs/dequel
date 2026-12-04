import type { Database, Server } from "../../../types";
import { dockerExec } from "../../../utils/docker-run";
import type { TableInfo } from "./shared";

export const postgresTables = async (dbRecord: Database, server: Server | null): Promise<TableInfo[]> => {
	const res = await dockerExec(
		dbRecord.containerName!,
		[
			"psql",
			"-U",
			dbRecord.username,
			"-d",
			dbRecord.databaseName,
			"-t",
			"-c",
			"SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name;",
		],
		server,
	);
	if (res.code !== 0) return [];
	return res.stdout
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.map((name) => ({ name, type: "table" }));
};

export const postgresQuery = async (dbRecord: Database, server: Server | null, query: string, startTime: number) => {
	const res = await dockerExec(
		dbRecord.containerName!,
		["psql", "-U", dbRecord.username, "-d", dbRecord.databaseName, "-A", "-F", "\t", "-c", query],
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

	const lastLine = lines[lines.length - 1];
	let affectedRows: number | undefined;
	if (/^(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)/i.test(lastLine)) {
		const match = lastLine.match(/\((\d+) rows?\)/);
		if (match) affectedRows = Number(match[1]);
	}

	const dataLines = lines.filter((line) => !line.startsWith("(") || !line.endsWith("rows)"));
	if (dataLines.length === 0) {
		return { rows: [], columns: [], affectedRows, executionTimeMs, rawOutput: res.stdout };
	}

	const columns = dataLines[0].split("\t");
	const rows: Record<string, unknown>[] = [];

	for (let i = 1; i < dataLines.length; i++) {
		const values = dataLines[i].split("\t");
		const row: Record<string, unknown> = {};
		columns.forEach((col, idx) => {
			row[col] = values[idx] ?? null;
		});
		rows.push(row);
	}

	return { rows, columns, affectedRows: affectedRows ?? rows.length, executionTimeMs, rawOutput: res.stdout };
};
