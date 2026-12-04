import { getServerById } from "../../../db/repo";
import type { Database } from "../../../types";
import { clickhouseQuery, clickhouseTables } from "./clickhouse";
import { mongoQuery, mongoTables } from "./mongo";
import { postgresQuery, postgresTables } from "./postgres";
import { redisQuery, redisTables } from "./redis";
import { isMysqlFamily, isRedisFamily, type QueryExecResult, type TableInfo } from "./shared";
import { sqlQuery, sqlTables } from "./sql";

export type { QueryExecResult, TableInfo } from "./shared";

export const getDatabaseTables = async (dbRecord: Database): Promise<TableInfo[]> => {
	if (!dbRecord.containerName) return [];
	const server = dbRecord.serverId ? await getServerById(dbRecord.serverId) : null;

	try {
		if (dbRecord.type === "postgresql") return await postgresTables(dbRecord, server);
		if (isMysqlFamily(dbRecord.type)) return await sqlTables(dbRecord, server);
		if (isRedisFamily(dbRecord.type)) return await redisTables(dbRecord, server);
		if (dbRecord.type === "mongodb") return (await mongoTables(dbRecord, server)) ?? [];
		if (dbRecord.type === "clickhouse") return await clickhouseTables(dbRecord, server);
		return [];
	} catch (error) {
		console.error("Failed to list database tables:", error);
		return [];
	}
};

export const executeDatabaseQuery = async (dbRecord: Database, query: string): Promise<QueryExecResult> => {
	if (!dbRecord.containerName) {
		throw new Error("Database container is not active");
	}
	const server = dbRecord.serverId ? await getServerById(dbRecord.serverId) : null;
	const startTime = Date.now();

	if (dbRecord.type === "postgresql") return postgresQuery(dbRecord, server, query, startTime);
	if (isMysqlFamily(dbRecord.type)) return sqlQuery(dbRecord, server, query, startTime);
	if (isRedisFamily(dbRecord.type)) return redisQuery(dbRecord, server, query, startTime);
	if (dbRecord.type === "mongodb") return mongoQuery(dbRecord, server, query, startTime);
	if (dbRecord.type === "clickhouse") return clickhouseQuery(dbRecord, server, query, startTime);

	throw new Error(`Unsupported database type: ${dbRecord.type}`);
};
