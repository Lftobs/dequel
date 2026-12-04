import type { Database, Server } from "../../../types";
import { dockerExec } from "../../../utils/docker-run";
import { parseRedisCommandArgs, redisClientBinary, type TableInfo } from "./shared";

const warnFilter = (l: string) => l.length > 0 && !l.startsWith("Warning:");

export const redisTables = async (dbRecord: Database, server: Server | null): Promise<TableInfo[]> => {
	const authArgs = dbRecord.password ? ["-a", dbRecord.password] : [];
	const bin = redisClientBinary(dbRecord.type);
	const script =
		"local keys = redis.call('KEYS', '*'); local res = {}; for i, k in ipairs(keys) do if i > 250 then break end; res[#res+1] = k .. '|||' .. (redis.call('TYPE', k)['ok'] or 'string') end; return res";
	const res = await dockerExec(dbRecord.containerName!, [bin, ...authArgs, "--raw", "EVAL", script, "0"], server);
	if (res.code === 0) {
		const lines = res.stdout
			.split("\n")
			.map((l) => l.trim())
			.filter(warnFilter);
		if (lines.length > 0) {
			return lines.map((line) => {
				const [name, type] = line.split("|||");
				return { name: name || line, type: type || "string" };
			});
		}
	}

	const fallbackRes = await dockerExec(dbRecord.containerName!, [bin, ...authArgs, "--raw", "KEYS", "*"], server);
	if (fallbackRes.code !== 0) return [];
	const keys = fallbackRes.stdout
		.split("\n")
		.map((l) => l.trim())
		.filter(warnFilter);
	return keys.slice(0, 100).map((name) => ({ name, type: "string" }));
};

export const redisQuery = async (dbRecord: Database, server: Server | null, query: string, startTime: number) => {
	const rawLines = query
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l.length > 0 && !l.startsWith("#"));

	if (rawLines.length === 0) {
		return { rows: [], columns: ["command", "result"], executionTimeMs: 0 };
	}

	const results: Record<string, unknown>[] = [];
	for (const line of rawLines) {
		const parts = parseRedisCommandArgs(line);
		if (parts.length === 0) continue;

		const redisArgs: string[] = [redisClientBinary(dbRecord.type)];
		if (dbRecord.password) {
			redisArgs.push("-a", dbRecord.password);
		}
		redisArgs.push(...parts);

		const res = await dockerExec(dbRecord.containerName!, redisArgs, server);
		const cleanOut = (res.stdout || "").replace(/^Warning: Using a password[^\n]*\n?/gm, "").trim();
		const cleanErr = (res.stderr || "").replace(/^Warning: Using a password[^\n]*\n?/gm, "").trim();
		const output = res.code === 0 ? cleanOut : cleanErr || cleanOut || "ERROR";
		results.push({
			command: line,
			result: output,
		});
	}

	const executionTimeMs = Date.now() - startTime;
	return {
		rows: results,
		columns: ["command", "result"],
		executionTimeMs,
		rawOutput: results.map((r) => `${r.command} => ${r.result}`).join("\n"),
	};
};
