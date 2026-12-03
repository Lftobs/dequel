import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/orchestrator/__tests__/compose-networks-runner.ts"], {
		cwd: `${import.meta.dir}/../../..`,
		timeout: 180000,
	});

const parse = (stdout: string) => {
	const lines = stdout.trim().split("\n");
	return JSON.parse(lines[lines.length - 1]);
};

describe("compose networks", () => {
	it("builds overrides, parses the network model, and validates configured lists", async () => {
		const r = parse((await run()).stdout);
		expect(r.overrideYaml).toEqual({
			emptyWithoutNetworks: true,
			emptyWithoutServices: true,
			emptyWithBlankService: true,
			attachesAndDeclares: true,
			dedupesAndTrims: true,
		});
		expect(r.model).toEqual({
			serviceNetworks: {
				web: ["default", "frontend"],
				db: ["frontend"],
			},
			declaredNetworks: ["internal", "legacy", "named", "shared"],
			externalNetworks: ["custom_net", "legacy", "legacy_real", "named", "shared"],
			brokenEmpty: true,
		});
		expect(r.undeclared).toEqual({
			reportsMissing: ["nope"],
			allDeclared: [],
		});
		expect(r.fileOverride).toEqual({
			yaml: expect.stringContaining("  legacy:\n    external: true"),
			emptyWithoutNetworks: true,
		});
	}, 180000);

	it("verifies external networks against the owning node and fails naming it", async () => {
		const r = parse((await run()).stdout);
		expect(r.verify).toEqual({
			namedServer: { message: 'External network "legacy" does not exist on server "NodeA"' },
			lastCallCarriesServer: true,
			localServer: { message: 'External network "legacy" does not exist on server "local"' },
			silentResolved: true,
		});
	}, 180000);

	it("validates compose networks and modes", async () => {
		const r = parse((await run()).stdout);
		expect(r.validateNetworks).toEqual({
			undefined: {},
			null: {},
			notArray: { error: "composeNetworks must be an array" },
			badName: { error: 'composeNetworks entry "bad name" must match [a-zA-Z0-9_.-]+' },
			tooLong: { error: "composeNetworks entries must be at most 64 characters" },
			tooMany: { error: "composeNetworks accepts at most 5 entries" },
			trimsDedupes: { value: ["legacy", "shared"] },
			charsetOk: { value: ["a.b_c-1"] },
		});
		expect(r.validateMode).toEqual({
			undefined: {},
			null: {},
			managed: { value: "managed" },
			raw: { value: "raw" },
			other: { error: "composeMode must be managed or raw" },
		});
	}, 180000);
});
