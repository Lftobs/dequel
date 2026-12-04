import { mock } from "bun:test";
import type { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { drizzle } from "drizzle-orm/node-postgres";
import { createRunnerDatabase } from "../../db/__tests__/runner-db";
import { setDbProvider } from "../../db/db-provider";
import * as schema from "../../db/schema";

const { pool, drop } = await createRunnerDatabase();
const db = drizzle(pool, { schema });
setDbProvider(async () => db);

const fileUrl = (relPath: string) => new URL(relPath, import.meta.url).toString();

interface StdinCall {
	args: string[];
	server: unknown;
	content: string;
}

const execCalls: { args: string[]; server: unknown }[] = [];
const stdinCalls: StdinCall[] = [];
const runCalls: { args: string[]; server: unknown }[] = [];
let stdinDelayMs = 0;

mock.module(fileUrl("../../utils/docker-run"), () => ({
	getDockerTargetArgs: mock(() => []),
	dockerRun: mock((cmd: string, args: string[], server: unknown) => {
		runCalls.push({ args: [cmd, ...args], server });
		return Promise.resolve("");
	}),
	dockerRunTry: mock(() => Promise.resolve("")),
	dockerRunStream: mock(() => null),
	dockerExec: mock((_container: string, args: string[], server: unknown) => {
		execCalls.push({ args, server });
		return Promise.resolve({ code: 0, stdout: "", stderr: "" });
	}),
	dockerExecStream: mock(() => null),
	dockerExecWithStdin: mock(async (_container: string, args: string[], input: Readable, server: unknown) => {
		const chunks: Buffer[] = [];
		input.on("data", (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
		await new Promise<void>((resolve) => input.on("end", resolve));
		if (stdinDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, stdinDelayMs));
		stdinCalls.push({ args, server, content: Buffer.concat(chunks).toString("utf8") });
		return { code: 0, stdout: "", stderr: "" };
	}),
	ensureContainerRemoved: mock(() => Promise.resolve()),
	ensureVolumeRemoved: mock(() => Promise.resolve()),
}));

const asUser = (user: unknown, path: string, init?: RequestInit) => {
	const req = new Request(`http://localhost${path}`, init);
	if (user) (req as any).dequelUser = user;
	return req;
};
const json = (res: Response) => res.json() as Promise<any>;
const expectData = async (res: Response) => {
	const body = await json(res);
	if (!body?.data) throw new Error(`expected data, got status=${res.status} body=${JSON.stringify(body)}`);
	return body.data;
};

const multipartBody = (filename: string, data: Buffer) => {
	const form = new FormData();
	form.append("file", new File([data], filename));
	return { method: "POST", body: form } as RequestInit;
};

const jsonBody = (data: unknown): RequestInit => ({
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify(data),
});

try {
	const { databasesRoutes } = await import("../../api/databases");
	const { createDatabase, createServer, findOrCreatePamUser, getDatabaseImport, updateDatabaseStatus } = await import(
		"../../db/repo"
	);

	const results: any = {};
	const root = await findOrCreatePamUser("ImportsRoot");

	const sshServer = await createServer({
		name: "SshNode",
		host: "203.0.113.9",
		port: 22,
		mode: "ssh",
		status: "connected",
	});
	const agentServer = await createServer({
		name: "AgentNode",
		host: "203.0.113.10",
		port: 22,
		mode: "agent",
		status: "connected",
	});

	const mkDb = async (name: string, type: string, serverId: string | null = null, status = "running") => {
		const record = await createDatabase({ name, type: type as never, serverId });
		await updateDatabaseStatus(record.id, status, `container-${name}`);
		return record;
	};

	const pgDb = await mkDb("pgtest", "postgresql");
	const mariadbDb = await mkDb("maritest", "mariadb");
	const chDb = await mkDb("chtest", "clickhouse");
	const mongoDb = await mkDb("mongotest", "mongodb");
	const redisDb = await mkDb("redistest", "redis");
	const sshDb = await mkDb("sshdb", "postgresql", sshServer.id);
	const agentDb = await mkDb("agentdb", "postgresql", agentServer.id);
	const stoppedDb = await mkDb("stoppeddb", "postgresql", null, "stopped");

	const handle = (path: string, init?: RequestInit) => databasesRoutes.handle(asUser(root, path, init));
	const postUpload = async (dbRecord: { id: string }, data: Buffer | string, filename = "dump.sql") =>
		handle(
			`/databases/${dbRecord.id}/import`,
			multipartBody(filename, Buffer.isBuffer(data) ? data : Buffer.from(data)),
		);
	const postJson = async (dbRecord: { id: string }, data: unknown) =>
		handle(`/databases/${dbRecord.id}/import`, jsonBody(data));
	const waitFor = async (importId: string) => {
		for (let i = 0; i < 100; i++) {
			const record = await getDatabaseImport(importId);
			if (record?.status === "completed" || record?.status === "failed") return record;
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		return null;
	};

	stdinCalls.length = 0;
	execCalls.length = 0;
	const uploadRes = await postUpload(pgDb, "CREATE TABLE t (id int);\n");
	const uploadRecord = await expectData(uploadRes);
	const uploadDone = await waitFor(uploadRecord.id);
	results.upload = {
		status: uploadRes.status,
		sourceType: uploadRecord?.sourceType,
		filename: uploadRecord?.filename,
		outcome: uploadDone?.status,
		sizeBytes: uploadDone?.sizeBytes,
		psqlPath: stdinCalls[0]?.args[0] === "psql" && !stdinCalls[0]?.args.includes("--clean"),
		content: stdinCalls[0]?.content.trim(),
		recreated: execCalls.some((c) => c.args[0] === "dropdb") && execCalls.some((c) => c.args[0] === "createdb"),
	};

	stdinCalls.length = 0;
	const customRes = await postUpload(pgDb, Buffer.concat([Buffer.from("PGDMP"), Buffer.alloc(40)]), "dump.dump");
	const customRecord = await expectData(customRes);
	await waitFor(customRecord.id);
	results.customFormat = {
		pgRestorePath: stdinCalls[0]?.args[0] === "pg_restore" && stdinCalls[0]?.args.includes("--clean"),
	};

	stdinCalls.length = 0;
	const gzipRes = await postUpload(pgDb, gzipSync(Buffer.from("SELECT 1;\n")), "dump.sql.gz");
	const gzipRecord = await expectData(gzipRes);
	await waitFor(gzipRecord.id);
	results.gzip = { content: stdinCalls[0]?.content.trim() };

	stdinCalls.length = 0;
	const textRes = await postJson(pgDb, { text: "SELECT 2;\n" });
	const textRecord = await expectData(textRes);
	await waitFor(textRecord.id);
	results.text = {
		status: textRes.status,
		sourceType: textRecord?.sourceType,
		content: stdinCalls[0]?.content.trim(),
	};

	const privateUrl = await postJson(pgDb, { url: "http://127.0.0.1/dump.sql" });
	results.privateUrl = { status: privateUrl.status, message: (await json(privateUrl)).message };

	const originalFetch = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		if (String(input).startsWith("https://example.com/redirect")) {
			return new Response(null, { status: 302, headers: { location: "http://10.0.0.5/x.sql" } });
		}
		return new Response(Buffer.from("CREATE TABLE u (id int);\n"), { status: 200 });
	}) as typeof fetch;
	stdinCalls.length = 0;
	const urlRes = await postJson(pgDb, { url: "https://example.com/dumps/app.sql" });
	const urlRecord = await expectData(urlRes);
	const urlDone = await waitFor(urlRecord.id);
	results.url = {
		status: urlRes.status,
		sourceType: urlRecord?.sourceType,
		outcome: urlDone?.status,
		content: stdinCalls[0]?.content.trim(),
	};
	stdinCalls.length = 0;
	const redirectPrivate = await postJson(pgDb, { url: "https://example.com/redirect" });
	results.urlRedirectPrivate = { status: redirectPrivate.status, message: (await json(redirectPrivate)).message };
	globalThis.fetch = originalFetch;

	stdinCalls.length = 0;
	const mariadbRes = await postJson(mariadbDb, { text: "CREATE TABLE m (id int);\n" });
	const mariadbRecord = await expectData(mariadbRes);
	await waitFor(mariadbRecord.id);
	results.mariadb = { client: stdinCalls[0]?.args[0] };

	const chRes = await postJson(chDb, { text: "CREATE TABLE c (id UInt32) ENGINE=MergeTree;\n" });
	const chRecord = await expectData(chRes);
	await waitFor(chRecord.id);
	results.clickhouse = {
		client: stdinCalls[stdinCalls.length - 1]?.args[0],
		multiquery: stdinCalls[stdinCalls.length - 1]?.args.includes("--multiquery"),
	};

	stdinCalls.length = 0;
	const mongoPlainRes = await postJson(mongoDb, { text: "not-a-bson" });
	const mongoPlainRecord = await expectData(mongoPlainRes);
	await waitFor(mongoPlainRecord.id);
	const mongoGzipRes = await postUpload(mongoDb, gzipSync(Buffer.from("bson-bytes")), "dump.archive.gz");
	const mongoGzipRecord = await expectData(mongoGzipRes);
	await waitFor(mongoGzipRecord.id);
	results.mongo = {
		archive: stdinCalls[0]?.args.includes("--archive") && stdinCalls[0]?.args.includes("--drop"),
		gzipFlag: stdinCalls[stdinCalls.length - 1]?.args.includes("--gzip"),
	};

	stdinCalls.length = 0;
	runCalls.length = 0;
	const rdbPayload = Buffer.concat([Buffer.from("REDIS0011"), Buffer.alloc(30)]);
	const rdbRes = await postUpload(redisDb, rdbPayload, "dump.rdb");
	const rdbRecord = await expectData(rdbRes);
	await waitFor(rdbRecord.id);
	const killIndex = runCalls.findIndex((c) => c.args.includes("kill"));
	const startIndex = runCalls.findIndex((c) => c.args.includes("start"));
	results.redisRdb = {
		fileSwap: stdinCalls[0]?.args[0] === "sh" && stdinCalls[0]?.content.length === rdbPayload.length,
		killThenStart: killIndex > -1 && startIndex > killIndex,
	};
	stdinCalls.length = 0;
	runCalls.length = 0;
	const redisTextRes = await postJson(redisDb, { text: "SET a b\n" });
	const redisTextRecord = await expectData(redisTextRes);
	await waitFor(redisTextRecord.id);
	const redisTextDone = await waitFor(redisTextRecord.id);
	results.redisText = {
		clientOnly: stdinCalls[0]?.args[0] === "redis-cli" && !stdinCalls[0]?.args.includes("DEBUG"),
		outcome: redisTextDone?.status,
	};

	stdinDelayMs = 300;
	const firstBusyRes = await postJson(pgDb, { text: "SELECT 'slow';\n" });
	const firstBusyRecord = await expectData(firstBusyRes);
	const secondBusyRes = await postJson(pgDb, { text: "SELECT 1;\n" });
	results.busy = {
		firstStatus: firstBusyRes.status,
		secondStatus: secondBusyRes.status,
		secondMessage: (await json(secondBusyRes)).message,
	};
	stdinDelayMs = 0;
	await waitFor(firstBusyRecord.id);

	const stoppedRes = await postJson(stoppedDb, { text: "SELECT 1;\n" });
	results.stopped = { status: stoppedRes.status, message: (await json(stoppedRes)).message };

	stdinCalls.length = 0;
	execCalls.length = 0;
	const sshRes = await postJson(sshDb, { text: "SELECT 1;\n" });
	const sshRecord = await expectData(sshRes);
	await waitFor(sshRecord.id);
	results.sshServer = {
		status: sshRes.status,
		serverPassedThrough: (stdinCalls[0]?.server as { id?: string })?.id === sshServer.id,
	};

	const agentRes = await postJson(agentDb, { text: "SELECT 1;\n" });
	results.agentServer = { status: agentRes.status, message: (await json(agentRes)).message };

	const listRes = await handle(`/databases/${pgDb.id}/imports`);
	const imports = await expectData(listRes);
	results.history = {
		status: listRes.status,
		count: imports.length,
		kinds: Array.from(new Set(imports.map((i: any) => i.sourceType))).sort(),
	};

	console.log(JSON.stringify(results));
} catch (err) {
	console.error(err);
	process.exitCode = 1;
} finally {
	await drop();
}
