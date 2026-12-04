import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/imports-runner.ts"], {
		cwd: `${import.meta.dir}/../../..`,
		timeout: 180000,
		env: {
			...process.env,
			TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://dequel:dequel@localhost:5433/dequel",
		},
	});

const parse = (stdout: string) => {
	const lines = stdout.trim().split("\n");
	return JSON.parse(lines[lines.length - 1]);
};

describe("database import api", () => {
	it("restores uploads through the engine adapters with replace semantics", async () => {
		const r = parse((await run()).stdout);
		expect(r.upload).toEqual({
			status: 201,
			sourceType: "upload",
			filename: "dump.sql",
			outcome: "completed",
			sizeBytes: 25,
			psqlPath: true,
			content: "CREATE TABLE t (id int);",
			recreated: true,
		});
		expect(r.customFormat).toEqual({ pgRestorePath: true });
		expect(r.gzip).toEqual({ content: "SELECT 1;" });
	}, 180000);

	it("imports from URLs with private-address guards and redirect checks", async () => {
		const r = parse((await run()).stdout);
		expect(r.privateUrl.status).toBe(400);
		expect(r.privateUrl.message).toContain("private address");
		expect(r.urlRedirectPrivate.status).toBe(400);
		expect(r.urlRedirectPrivate.message).toContain("private address");
		expect(r.url).toEqual({
			status: 201,
			sourceType: "url",
			outcome: "completed",
			content: "CREATE TABLE u (id int);",
		});
		expect(r.text).toEqual({
			status: 201,
			sourceType: "text",
			content: "SELECT 2;",
		});
	}, 180000);

	it("selects the right client and flags per engine", async () => {
		const r = parse((await run()).stdout);
		expect(r.mariadb).toEqual({ client: "mariadb" });
		expect(r.clickhouse).toEqual({ client: "clickhouse-client", multiquery: true });
		expect(r.mongo).toEqual({ archive: true, gzipFlag: true });
		expect(r.redisRdb).toEqual({ fileSwap: true, killThenStart: true });
		expect(r.redisText).toEqual({ clientOnly: true, outcome: "completed" });
	}, 180000);

	it("rejects concurrent imports, stopped databases, and agent nodes", async () => {
		const r = parse((await run()).stdout);
		expect(r.busy).toEqual({
			firstStatus: 201,
			secondStatus: 400,
			secondMessage: "An import is already running for this database",
		});
		expect(r.stopped.status).toBe(400);
		expect(r.stopped.message).toContain("must be running");
		expect(r.agentServer.status).toBe(400);
		expect(r.agentServer.message).toContain("agent mode, which does not support dump imports");
	}, 180000);

	it("rides the server transport for ssh nodes and records history", async () => {
		const r = parse((await run()).stdout);
		expect(r.sshServer).toEqual({ status: 201, serverPassedThrough: true });
		expect(r.history.status).toBe(200);
		expect(r.history.count).toBeGreaterThan(3);
		expect(r.history.kinds).toEqual(["text", "upload", "url"]);
	}, 180000);
});
