import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { requireImportDump } from "../backup/adapter";
import { getAdapter } from "../backup/adapters";
import { getServerById } from "../db/repo";
import { createDatabaseImport, updateDatabaseImport } from "../db/repo/imports";
import type { Database, Server } from "../types";
import { peekHeader } from "../utils/stream-peek";

const MAX_IMPORT_BYTES = 512 * 1024 * 1024;
const URL_FETCH_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 3;

export type ImportSourceType = "upload" | "url" | "text";

export interface ImportSource {
	type: ImportSourceType;
	filename: string | null;
	sizeBytes: number | null;
	open: () => Promise<Readable>;
}

export class ImportValidationError extends Error {
	readonly status = 400;
}

const isPrivateIp = (ip: string): boolean => {
	const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
	if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) {
		const parts = v4.split(".").map(Number);
		if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
		if (parts[0] === 169 && parts[1] === 254) return true;
		if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
		if (parts[0] === 192 && parts[1] === 168) return true;
		if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
		return false;
	}
	const groups = expandIpv6(ip);
	if (groups.length !== 8) return true;
	if (groups.every((g) => g === 0)) return true;
	if (groups[0] === 0 && groups[1] === 0 && groups.slice(2, 7).every((g) => g === 0) && groups[7] === 1) return true;
	if (groups[0] >= 0xfc00 && groups[0] <= 0xfdff) return true;
	if (groups[0] >= 0xfe80 && groups[0] <= 0xfebf) return true;
	if (groups[0] === 0x0064 && groups[1] === 0) return true;
	if (groups[0] >= 0xff00) return true;
	if (groups[0] >= 0x2000 && groups[0] <= 0x3fff) {
		if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;
		return false;
	}
	return true;
};

const expandIpv6 = (ip: string): number[] => {
	const [head, tail] = ip.split("::");
	const headParts = head ? head.split(":").filter(Boolean) : [];
	const tailParts = tail ? tail.split(":").filter(Boolean) : [];
	const missing = 8 - headParts.length - tailParts.length;
	return [...headParts, ...Array(Math.max(0, missing)).fill("0"), ...tailParts].map((group) =>
		Number.parseInt(group || "0", 16),
	);
};

const assertPublicHost = async (hostname: string): Promise<void> => {
	const dns = await import("node:dns");
	const addresses = await dns.promises.lookup(hostname, { all: true }).catch(() => []);
	if (addresses.length === 0) throw new ImportValidationError(`Could not resolve ${hostname}`);
	for (const { address } of addresses) {
		if (isPrivateIp(address)) throw new ImportValidationError(`Refusing to fetch from a private address (${address})`);
	}
};

export const resolveImportUrl = async (rawUrl: string): Promise<ImportSource> => {
	let start: URL;
	try {
		start = new URL(rawUrl);
	} catch {
		throw new ImportValidationError("url must be a valid absolute URL");
	}
	if (start.protocol !== "http:" && start.protocol !== "https:") {
		throw new ImportValidationError("url must use http or https");
	}
	await assertPublicHost(start.hostname);

	let current = start;
	let response: Response | null = null;
	for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), URL_FETCH_TIMEOUT_MS);
		try {
			const res = await fetch(current, { signal: controller.signal, redirect: "manual" });
			if ([301, 302, 303, 307, 308].includes(res.status)) {
				const location = res.headers.get("location");
				res.body?.cancel();
				if (!location) throw new ImportValidationError("URL redirect has no location");
				current = new URL(location, current);
				await assertPublicHost(current.hostname);
				continue;
			}
			if (!res.ok) throw new ImportValidationError(`URL returned status ${res.status}`);
			const declared = Number(res.headers.get("content-length") ?? "");
			if (Number.isInteger(declared) && declared > MAX_IMPORT_BYTES) {
				throw new ImportValidationError(`Dump is larger than the ${MAX_IMPORT_BYTES / (1024 * 1024)}MB limit`);
			}
			response = res;
			break;
		} catch (err) {
			if (err instanceof ImportValidationError) throw err;
			throw new ImportValidationError(`Could not fetch ${current.host}`);
		} finally {
			clearTimeout(timer);
		}
	}
	if (!response?.body) throw new ImportValidationError("URL response has no body");

	const body = response.body;
	const filename = decodeURIComponent(current.pathname.split("/").pop() || "") || null;
	const sizeBytes = Number(response.headers.get("content-length") ?? "") || null;
	return {
		type: "url",
		filename,
		sizeBytes,
		open: async () => Readable.fromWeb(body as never),
	};
};

export const resolveImportBuffer = (
	data: Buffer,
	sourceType: ImportSourceType,
	filename: string | null,
): ImportSource => {
	if (data.length > MAX_IMPORT_BYTES) {
		throw new ImportValidationError(`Dump is larger than the ${MAX_IMPORT_BYTES / (1024 * 1024)}MB limit`);
	}
	return {
		type: sourceType,
		filename,
		sizeBytes: data.length,
		open: async () => Readable.from(data),
	};
};

export const prepareImportStream = async (source: ImportSource, engine: Database["type"]) => {
	const stream = await source.open();
	const { header, stream: sniffed } = await peekHeader(stream, 2);
	if (header[0] === 0x1f && header[1] === 0x8b) {
		if (engine === "mongodb") return { stream: sniffed, gzip: true };
		return { stream: sniffed.pipe(createGunzip()), gzip: false };
	}
	return { stream: sniffed, gzip: false };
};

const inFlight = new Map<string, Promise<void>>();

export const isImportInFlight = (databaseId: string): boolean => inFlight.has(databaseId);

const buildImportContext = (dbRecord: Database, server: Server | null) => ({
	target: {
		id: dbRecord.id,
		type: "managed" as const,
		engine: dbRecord.type,
		containerName: dbRecord.containerName ?? "",
		databaseName: dbRecord.databaseName,
		serverId: dbRecord.serverId,
		credentials: { username: dbRecord.username, password: dbRecord.password },
	},
	server,
});

const IMPORT_READY_TIMEOUT_MS = 120_000;

const waitForEngineReady = async (
	adapter: ReturnType<typeof getAdapter>,
	ctx: ReturnType<typeof buildImportContext>,
): Promise<void> => {
	const deadline = Date.now() + IMPORT_READY_TIMEOUT_MS;
	while (Date.now() < deadline) {
		if (await adapter.ping(ctx)) return;
		await new Promise((resolve) => setTimeout(resolve, 2000));
	}
	throw new Error(`Database engine did not become ready for import within ${IMPORT_READY_TIMEOUT_MS / 1000}s`);
};

const importOnce = async (
	dbRecord: Database,
	server: Server | null,
	importId: string,
	source: ImportSource,
): Promise<void> => {
	const prepared = await prepareImportStream(source, dbRecord.type);
	await updateDatabaseImport(importId, {
		status: "running",
		sizeBytes: source.sizeBytes ?? null,
	});
	const adapter = getAdapter(dbRecord.type);
	const ctx = buildImportContext(dbRecord, server);
	await waitForEngineReady(adapter, ctx);
	const importDump = requireImportDump(adapter);
	await importDump(ctx, prepared.stream, { gzip: prepared.gzip });
	await updateDatabaseImport(importId, { status: "completed", sizeBytes: source.sizeBytes ?? null });
};

export const startDatabaseImport = async (dbRecord: Database, source: ImportSource): Promise<string> => {
	if (inFlight.has(dbRecord.id)) throw new ImportValidationError("An import is already running for this database");
	if (dbRecord.status !== "running") throw new ImportValidationError("Database must be running to import a dump");
	const server: Server | null = dbRecord.serverId ? await getServerById(dbRecord.serverId) : null;
	if (server?.mode === "agent") {
		throw new ImportValidationError(`Server "${server.name}" uses agent mode, which does not support dump imports`);
	}

	const record = await createDatabaseImport({
		databaseId: dbRecord.id,
		sourceType: source.type,
		filename: source.filename,
		sizeBytes: source.sizeBytes,
	});

	const task = (async () => {
		try {
			await importOnce(dbRecord, server, record.id, source);
		} catch (err) {
			await updateDatabaseImport(record.id, {
				status: "failed",
				error: err instanceof Error ? err.message : String(err),
			}).catch(() => {});
		} finally {
			inFlight.delete(dbRecord.id);
		}
	})();
	inFlight.set(dbRecord.id, task);
	return record.id;
};
