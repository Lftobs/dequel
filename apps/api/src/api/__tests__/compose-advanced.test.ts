import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/compose-advanced-runner.ts"], {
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

describe("compose advanced api", () => {
	it("defaults to managed mode with no networks and round-trips mode, networks, and service env", async () => {
		const r = parse((await run()).stdout);
		expect(r.defaults).toEqual({
			status: 200,
			composeMode: "managed",
			composeNetworks: [],
			composeHasServices: true,
		});
		expect(r.patch).toEqual({
			status: 200,
			composeMode: "raw",
			composeNetworks: ["legacy_net"],
			getComposeMode: "raw",
			getComposeNetworks: ["legacy_net"],
			serviceEnv: { FOO: "bar" },
		});
	}, 180000);

	it("rejects invalid compose modes and network lists on PATCH", async () => {
		const r = parse((await run()).stdout);
		expect(r.patchValidation.badMode).toEqual({
			status: 400,
			message: "composeMode must be managed or raw",
		});
		expect(r.patchValidation.networksNotArray).toEqual({
			status: 400,
			message: "composeNetworks must be an array",
		});
		expect(r.patchValidation.badNetworkName).toEqual({
			status: 400,
			message: 'composeNetworks entry "bad name" must match [a-zA-Z0-9_.-]+',
		});
		expect(r.patchValidation.tooManyNetworks).toEqual({
			status: 400,
			message: "composeNetworks accepts at most 5 entries",
		});
	}, 180000);

	it("rejects invalid per-service env keys and oversized env maps on PATCH", async () => {
		const r = parse((await run()).stdout);
		expect(r.patchValidation.badEnvKey).toEqual({
			status: 400,
			message: 'service env key "bad-key" must match [A-Za-z_][A-Za-z0-9_]*',
		});
		expect(r.patchValidation.tooManyEnvKeys).toEqual({
			status: 400,
			message: "service env accepts at most 50 entries",
		});
	}, 180000);

	it("requires compose YAML and rejects the same advanced fields on PUT", async () => {
		const r = parse((await run()).stdout);
		expect(r.putValidation.missingCompose).toEqual({
			status: 400,
			message: "Compose YAML content is required",
		});
		expect(r.putValidation.badMode).toEqual({
			status: 400,
			message: "composeMode must be managed or raw",
		});
		expect(r.putValidation.networksNotArray).toEqual({
			status: 400,
			message: "composeNetworks must be an array",
		});
		expect(r.putValidation.badNetworkName).toEqual({
			status: 400,
			message: 'composeNetworks entry "bad name" must match [a-zA-Z0-9_.-]+',
		});
		expect(r.putValidation.tooManyNetworks).toEqual({
			status: 400,
			message: "composeNetworks accepts at most 5 entries",
		});
		expect(r.putValidation.badEnvKey).toEqual({
			status: 400,
			message: 'service env key "bad-key" must match [A-Za-z_][A-Za-z0-9_]*',
		});
		expect(r.putValidation.tooManyEnvKeys).toEqual({
			status: 400,
			message: "service env accepts at most 50 entries",
		});
	}, 180000);
});
