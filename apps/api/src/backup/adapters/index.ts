import type { BackupAdapter } from "../adapter";
import type { DatabaseType } from "../types";
import { clickhouseAdapter } from "./clickhouse";
import { mariadbAdapter } from "./mariadb";
import { mongoAdapter } from "./mongodb";
import { mysqlAdapter } from "./mysql";
import { postgresAdapter } from "./postgres";
import { createRedisFamilyAdapter } from "./redis-family";

const adapters: Record<DatabaseType, BackupAdapter> = {
	postgresql: postgresAdapter,
	mysql: mysqlAdapter,
	mariadb: mariadbAdapter,
	redis: createRedisFamilyAdapter({ engine: "redis", clientBin: "redis-cli" }),
	dragonfly: createRedisFamilyAdapter({ engine: "dragonfly", clientBin: "redis-cli" }),
	keydb: createRedisFamilyAdapter({ engine: "keydb", clientBin: "keydb-cli" }),
	mongodb: mongoAdapter,
	clickhouse: clickhouseAdapter,
};

export function getAdapter(engine: DatabaseType): BackupAdapter {
	const adapter = adapters[engine];
	if (!adapter) throw new Error(`No backup adapter for engine: ${engine}`);
	return adapter;
}
