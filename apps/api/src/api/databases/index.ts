import { isIP } from "node:net";
import { Elysia } from "elysia";
import {
	type ImportSource,
	ImportValidationError,
	resolveImportBuffer,
	resolveImportUrl,
	startDatabaseImport,
} from "../../databases/import";
import { validateDatabaseCreate } from "../../databases/validation";
import {
	createDatabase as createDbRecord,
	deleteDatabase,
	getDatabaseById,
	getDatabaseImport,
	getProjectById,
	getServerById,
	listAllDatabases,
	listDatabaseImports,
	listDatabases,
	updateDatabaseSettings,
	updateDatabaseStatus,
} from "../../db/repo";
import { loadCaddyCert } from "../../tunnels/cert-store";
import type { Database } from "../../types";
import { config } from "../../utils/config";
import { DB_GATEWAY_EXCLUDED_TYPES, removeDbGatewayRoute, syncDbGatewayRoute } from "../../utils/db-caddy-route";
import { resolveServerIp } from "../../utils/dns";
import { probeTcp } from "../../utils/tcp-probe";
import { created, fail, ok } from "../response";
import { executeDatabaseQuery, getDatabaseTables } from "./query";

const REDIS_FAMILY_TYPES = new Set(["redis", "dragonfly", "keydb"]);
const isRedisFamily = (type: string): boolean => REDIS_FAMILY_TYPES.has(type);

const sanitizeDatabase = <T extends { password: string; connectionString: string }>(database: T) => ({
	...database,
	password: "",
	connectionString: "",
});

type DatabaseRecord = NonNullable<Awaited<ReturnType<typeof getDatabaseById>>>;

const dbOperationLock = new Map<string, Promise<void>>();

const withDatabaseLock = <T>(id: string, operation: () => Promise<T>): Promise<T> => {
	const previous = dbOperationLock.get(id) ?? Promise.resolve();
	let tail!: Promise<void>;
	const result = previous.then(async () => {
		try {
			return await operation();
		} finally {
			if (dbOperationLock.get(id) === tail) dbOperationLock.delete(id);
		}
	});
	tail = result.then(
		() => undefined,
		() => undefined,
	);
	dbOperationLock.set(id, tail);
	return result;
};

const BUSY_STATUSES = new Set<Database["status"]>(["provisioning", "restarting", "deleting", "deletion_failed"]);

const busyError = (dbRecord: DatabaseRecord, set: any) => {
	if (BUSY_STATUSES.has(dbRecord.status)) {
		set.status = 409;
		return fail(`Database is ${dbRecord.status}; wait for the current operation to finish`);
	}
	return null;
};

const isNonLoopbackIp = (value: string): boolean => {
	if (isIP(value) !== 4) return false;
	return !value.startsWith("127.");
};

const resolveDbExternalHost = async (serverId: string | null): Promise<string> => {
	if (serverId) {
		const server = await getServerById(serverId);
		if (server && isNonLoopbackIp(server.host)) return server.host;
	}
	return resolveServerIp();
};

const createManagedDatabase = async (body: any, projectId: string | null, set: any) => {
	if (projectId && !(await getProjectById(projectId))) {
		set.status = 404;
		return fail("Project not found");
	}
	const validation = validateDatabaseCreate(body ?? {});
	if (!validation.ok) {
		set.status = 400;
		return fail(validation.error);
	}
	const existing = await listAllDatabases();
	if (existing.some((database) => database.name.toLowerCase() === validation.input.name.toLowerCase())) {
		set.status = 409;
		return fail("A database with this name already exists");
	}
	const dbRecord = await createDbRecord({ ...validation.input, projectId });
	void syncDbGatewayRoute(dbRecord);
	const { provisionDatabase } = await import("../../databases/manager");
	provisionDatabase(dbRecord).catch((err: Error) => console.error("DB provision failed", err));
	return created(sanitizeDatabase(dbRecord));
};

const findDatabase = async (id: string, set: any) => {
	const dbRecord = await getDatabaseById(id);
	if (!dbRecord) {
		set.status = 404;
		return null;
	}
	return dbRecord;
};

export const databasesRoutes = new Elysia()
	.get("/databases", async () => ok((await listAllDatabases()).map(sanitizeDatabase)))
	.post("/databases", async ({ body, set }: any) => createManagedDatabase(body, body?.projectId || null, set))
	.get("/projects/:id/databases", async ({ params }) => ok((await listDatabases(params.id)).map(sanitizeDatabase)))
	.post("/projects/:id/databases", async ({ params, body, set }: any) => createManagedDatabase(body, params.id, set))
	.get("/databases/:id", async ({ params: { id }, set }) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		const { measureDatabaseStorage } = await import("../../databases/manager");
		const staleStorage = Date.now() - new Date(dbRecord.updatedAt).getTime() > 5 * 60_000;
		if (dbRecord.status !== "provisioning" && staleStorage) {
			await measureDatabaseStorage(dbRecord).catch(() => dbRecord.storageUsedMb);
		}
		return ok(sanitizeDatabase((await getDatabaseById(id))!));
	})
	.get("/databases/:id/credentials", async ({ params: { id }, set }) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		const baseDomain = config.caddyBaseDomain;
		const gatewayHost =
			dbRecord.publicAccess &&
			dbRecord.status === "running" &&
			!DB_GATEWAY_EXCLUDED_TYPES.has(dbRecord.type) &&
			baseDomain &&
			baseDomain !== "localhost"
				? `${dbRecord.internalHost}.${baseDomain}`
				: null;
		if (gatewayHost) {
			const reachable = await probeTcp(gatewayHost, 443);
			const hasRealCert = config.caddyDataDir
				? (await loadCaddyCert(config.caddyDataDir, gatewayHost)) !== null
				: false;
			return ok({
				username: dbRecord.username,
				password: dbRecord.password,
				internalConnectionString: dbRecord.connectionString,
				externalConnectionString: buildGatewayConnectionString(dbRecord, gatewayHost, hasRealCert),
				externalHost: gatewayHost,
				externalPort: 443,
				externalReachable: reachable,
				warning: reachable
					? null
					: `Gateway endpoint ${gatewayHost}:443 is not reachable from the network — check the gateway service and DNS.`,
			});
		}
		const externalHost =
			dbRecord.publicAccess && dbRecord.externalPort ? await resolveDbExternalHost(dbRecord.serverId ?? null) : null;
		const usableHost = externalHost && isNonLoopbackIp(externalHost) ? externalHost : null;
		if (usableHost && dbRecord.externalPort) {
			const reachable = await probeTcp(usableHost, dbRecord.externalPort);
			return ok({
				username: dbRecord.username,
				password: dbRecord.password,
				internalConnectionString: dbRecord.connectionString,
				externalConnectionString: buildConnectionString(dbRecord, usableHost, dbRecord.externalPort),
				externalHost: usableHost,
				externalPort: dbRecord.externalPort,
				externalReachable: reachable,
				warning: reachable
					? null
					: `Public endpoint ${usableHost}:${dbRecord.externalPort} is not reachable — open the port in your cloud security group or firewall to allow external clients.`,
			});
		}
		return ok({
			username: dbRecord.username,
			password: dbRecord.password,
			internalConnectionString: dbRecord.connectionString,
			externalConnectionString: null,
			externalHost: null,
			externalPort: null,
			externalReachable: null,
			warning: null,
		});
	})
	.get("/databases/:id/imports", async ({ params: { id }, set }) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		return ok(await listDatabaseImports(id));
	})
	.post("/databases/:id/import", async ({ params: { id }, request, set }: any) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		try {
			const contentType = request.headers.get("content-type") ?? "";
			let source: ImportSource;
			if (contentType.includes("multipart/form-data")) {
				const form = await request.formData();
				const file = form.get("file");
				if (!(file instanceof File)) {
					set.status = 400;
					return fail("file field is required for a dump upload");
				}
				if (file.size === 0) {
					set.status = 400;
					return fail("Dump file is empty");
				}
				source = resolveImportBuffer(Buffer.from(await file.arrayBuffer()), "upload", file.name || "dump");
			} else {
				const body = await request.json().catch(() => null);
				if (typeof body?.url === "string" && body.url.trim()) {
					source = await resolveImportUrl(body.url.trim());
				} else if (typeof body?.text === "string" && body.text.trim()) {
					source = resolveImportBuffer(Buffer.from(body.text, "utf8"), "text", body.filename ?? null);
				} else {
					set.status = 400;
					return fail("Provide a multipart file, or JSON with url or text");
				}
			}
			const importId = await startDatabaseImport(dbRecord, source);
			set.status = 201;
			return created(await getDatabaseImport(importId));
		} catch (err) {
			if (err instanceof ImportValidationError) {
				set.status = err.status;
				return fail(err.message);
			}
			throw err;
		}
	})
	.post("/databases/:id/start", async ({ params: { id }, set }) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		return withDatabaseLock(id, async () => {
			const latest = (await getDatabaseById(id))!;
			const blocked = busyError(latest, set);
			if (blocked) return blocked;
			const { startDatabase } = await import("../../databases/manager");
			await startDatabase(latest);
			return ok(sanitizeDatabase((await getDatabaseById(id))!));
		});
	})
	.post("/databases/:id/stop", async ({ params: { id }, set }) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		return withDatabaseLock(id, async () => {
			const latest = (await getDatabaseById(id))!;
			const blocked = busyError(latest, set);
			if (blocked) return blocked;
			const { stopDatabase } = await import("../../databases/manager");
			await stopDatabase(latest);
			return ok(sanitizeDatabase((await getDatabaseById(id))!));
		});
	})
	.post("/databases/:id/restart", async ({ params: { id }, set }) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		return withDatabaseLock(id, async () => {
			const latest = (await getDatabaseById(id))!;
			const blocked = busyError(latest, set);
			if (blocked) return blocked;
			const { restartDatabase } = await import("../../databases/manager");
			await restartDatabase(latest);
			return ok(sanitizeDatabase((await getDatabaseById(id))!));
		});
	})
	.post("/databases/:id/retry", async ({ params: { id }, set }) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		return withDatabaseLock(id, async () => {
			const latest = (await getDatabaseById(id))!;
			if (latest.status !== "failed") {
				set.status = 409;
				return fail("Only failed databases can be retried");
			}
			await updateDatabaseStatus(id, "provisioning");
			const { provisionDatabase } = await import("../../databases/manager");
			provisionDatabase((await getDatabaseById(id))!).catch((err: Error) =>
				console.error("DB reprovision failed", err),
			);
			return ok(sanitizeDatabase((await getDatabaseById(id))!));
		});
	})
	.get("/databases/:id/tables", async ({ params: { id }, set }) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		try {
			const tables = await getDatabaseTables(dbRecord);
			return ok(tables);
		} catch (err: any) {
			set.status = 500;
			return fail(err.message || "Failed to fetch database tables");
		}
	})
	.post("/databases/:id/query", async ({ params: { id }, body, set }: any) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		if (!body?.query) {
			set.status = 400;
			return fail("query parameter is required");
		}
		try {
			const result = await executeDatabaseQuery(dbRecord, body.query);
			return ok(result);
		} catch (err: any) {
			set.status = 400;
			return fail(err.message || "Query execution failed");
		}
	})
	.patch("/databases/:id", async ({ params: { id }, body, set }: any) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		const updated = await updateDatabaseSettings(id, {
			name: body?.name,
			cpuLimit: body?.cpuLimit,
			memoryLimitMb: body?.memoryLimitMb,
			storageLimitMb: body?.storageLimitMb,
			publicAccess: body?.publicAccess,
			allowPublicAccessFromAnywhere: body?.allowPublicAccessFromAnywhere,
			allowedCidrs: body?.allowedCidrs,
			backupEnabled: body?.backupEnabled,
			backupSchedule: body?.backupSchedule,
			backupRetention: body?.backupRetention,
		});
		if (!updated) {
			set.status = 404;
			return fail("Database not found");
		}
		void syncDbGatewayRoute(updated);
		return ok(sanitizeDatabase(updated));
	})
	.delete("/databases/:id", async ({ params: { id }, set }) => {
		const dbRecord = await findDatabase(id, set);
		if (!dbRecord) return fail("Database not found");
		return withDatabaseLock(id, async () => {
			const latest = (await getDatabaseById(id))!;
			if (latest.status === "deleting") {
				set.status = 409;
				return fail("Database is already being deleted");
			}
			const { deprovisionDatabase, waitForProvision } = await import("../../databases/manager");
			await waitForProvision(id);
			await updateDatabaseStatus(id, "deleting");
			const current = (await getDatabaseById(id)) ?? latest;
			try {
				await deprovisionDatabase(current);
			} catch (error) {
				console.error(`Failed to deprovision database ${id}:`, error);
				await updateDatabaseStatus(id, "deletion_failed");
				set.status = 502;
				return fail("Database resources could not be deleted; cleanup will be retried automatically");
			}
			await deleteDatabase(id);
			void removeDbGatewayRoute(current);
			return ok(null, "Database deleted");
		});
	});

const buildConnectionString = (dbRecord: DatabaseRecord, host: string, port: number) => {
	if (isRedisFamily(dbRecord.type)) return `redis://:${dbRecord.password}@${host}:${port}`;
	if (dbRecord.type === "mongodb") {
		return `mongodb://${dbRecord.username}:${dbRecord.password}@${host}:${port}/${dbRecord.databaseName}?authSource=admin`;
	}
	if (dbRecord.type === "mariadb") {
		return `mariadb://${dbRecord.username}:${dbRecord.password}@${host}:${port}/${dbRecord.databaseName}`;
	}
	if (dbRecord.type === "clickhouse") {
		return `clickhouse://${dbRecord.username}:${dbRecord.password}@${host}:${port}/${dbRecord.databaseName}`;
	}
	const protocol = dbRecord.type === "mysql" ? "mysql" : "postgresql";
	return `${protocol}://${dbRecord.username}:${dbRecord.password}@${host}:${port}/${dbRecord.databaseName}`;
};

const buildGatewayConnectionString = (dbRecord: DatabaseRecord, host: string, hasRealCert: boolean) => {
	const auth = `${dbRecord.username}:${dbRecord.password}`;
	const path = `/${dbRecord.databaseName}`;
	if (isRedisFamily(dbRecord.type)) return `rediss://:${dbRecord.password}@${host}:443`;
	if (dbRecord.type === "mongodb") {
		const tls = hasRealCert ? "tls=true" : "tls=true&tlsAllowInvalidCertificates=true";
		return `mongodb://${auth}@${host}:443${path}?authSource=admin&${tls}`;
	}
	return `postgresql://${auth}@${host}:443${path}?sslmode=require`;
};
