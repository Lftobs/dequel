import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/orchestrator/__tests__/compose-raw-runner.ts"], {
		cwd: `${import.meta.dir}/../../..`,
		timeout: 180000,
	});

const parse = (stdout: string) => {
	const lines = stdout.trim().split("\n");
	return JSON.parse(lines[lines.length - 1]);
};

describe("raw compose passthrough", () => {
	it("deploys the compose file verbatim with no overrides, no rename, and no domain routing", async () => {
		const r = parse((await run()).stdout);
		expect(r.deployRawCompose).toEqual({
			spawnCount: 1,
			spawnCmd: true,
			spawnArgs: expect.arrayContaining(["compose", "-f", expect.stringContaining("docker-compose.yml"), "up", "-d"]),
			fileByteIdentical: true,
			overrideWrites: 0,
			envWrites: 0,
		});
		expect(r.deployRawCompose.spawnArgs).not.toContain("-p");
		expect(r.buildRawCompose).toEqual({
			spawnCount: 1,
			spawnArgs: ["compose", "-f", expect.stringContaining("docker-compose.yml"), "build"],
		});
	}, 180000);

	it("tears down previous stacks before starting and logs the raw warning", async () => {
		const r = parse((await run()).stdout);
		expect(r.rawDeploy).toEqual({
			containerName: "mystack",
			liveUrl: null,
			warnsRawMode: true,
			logsDeclaredNetworks: true,
			teardownOrder: true,
			spawnCount: 1,
			spawnWithoutProjectFlag: true,
			overrideWrites: 0,
			caddyWrites: 0,
		});
	}, 180000);

	it("fails naming the node when a configured external network is missing there", async () => {
		const r = parse((await run()).stdout);
		expect(r.missingNetworkOnNode).toEqual({
			message: 'External network "legacy" does not exist on server "NodeA"',
			spawnCount: 0,
		});
		expect(r.missingNetworkLocal).toEqual({
			message: 'External network "legacy" does not exist on server "local"',
		});
		expect(r.undeclaredNetwork).toEqual({
			message:
				"Raw compose file does not declare external network(s): nope. Declare them under networks: with external: true.",
			spawnCount: 0,
		});
	}, 180000);
});
