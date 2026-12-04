import type { DatabaseType } from "../../../types";

export interface QueryExecResult {
	rows: Record<string, unknown>[];
	columns: string[];
	affectedRows?: number;
	executionTimeMs: number;
	rawOutput?: string;
}

export interface TableInfo {
	name: string;
	rowCount?: number;
	type?: string;
}

export const sqlClientBinary = (type: DatabaseType): string => (type === "mariadb" ? "mariadb" : "mysql");

export const redisClientBinary = (type: DatabaseType): string => (type === "keydb" ? "keydb-cli" : "redis-cli");

export const isRedisFamily = (type: string): boolean => type === "redis" || type === "dragonfly" || type === "keydb";

export const isMysqlFamily = (type: string): boolean => type === "mysql" || type === "mariadb";

export function parseRedisCommandArgs(input: string): string[] {
	const regex = /(?:[^\s"']+|"[^"]*"|'[^']*')+/g;
	const matches = input.match(regex) || [];
	return matches.map((arg) => {
		if ((arg.startsWith('"') && arg.endsWith('"')) || (arg.startsWith("'") && arg.endsWith("'"))) {
			return arg.slice(1, -1);
		}
		return arg;
	});
}

export const parseTsvRows = (lines: string[]): { columns: string[]; rows: Record<string, unknown>[] } => {
	const columns = lines[0].split("\t");
	const rows: Record<string, unknown>[] = [];

	for (let i = 1; i < lines.length; i++) {
		const values = lines[i].split("\t");
		const row: Record<string, unknown> = {};
		columns.forEach((col, idx) => {
			row[col] = values[idx] ?? null;
		});
		rows.push(row);
	}

	return { columns, rows };
};
