import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/domain-environments-runner.ts"], {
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

describe("domain environment scoping", () => {
	it("defaults new domains to the project production environment and joins environment fields", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.createDefault).toEqual({
			environmentId: r.createDefault.environmentId,
			matchesProduction: true,
			environmentName: "Production",
			environmentSlug: "production",
		});
		expect(r.createUnknownSlug.matchesProduction).toBe(true);
	}, 180000);

	it("resolves explicit environment id or slug and rejects cross-project or unknown ids", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.createSlug).toMatchObject({ matchesStaging: true, environmentName: "Staging" });
		expect(r.createIdWins).toEqual({
			environmentId: r.createIdWins.environmentId,
			matchesStaging: true,
		});
		expect(r.createCrossProject).toEqual({ status: 400 });
		expect(r.createUnknownId).toEqual({ status: 400 });
	}, 180000);

	it("validates environment ownership at the repo layer and keeps repo-created domains unscoped by default", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.repoCreate).toEqual({
			stagingMatch: true,
			unscopedEnvironmentId: null,
			crossProjectError: "EnvironmentValidationError",
		});
	}, 180000);

	it("filters the domain list by environment id or legacy slug", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.list.allCount).toBe(7);
		expect(r.list.unfilteredRepoCount).toBe(7);
		expect(r.list.stagingByIdDomains).toEqual([
			"repo-staging.example.com",
			"staging-id.example.com",
			"staging-slug.example.com",
		]);
		expect(r.list.stagingBySlugDomains).toEqual(r.list.stagingByIdDomains);
		expect(r.list.productionDomains).toEqual(["default.example.com", "fallback.example.com"]);
		expect(r.list.crossProjectStatus).toBe(400);
		expect(r.list.unknownIdStatus).toBe(400);
		expect(r.list.legacyRowEnvironmentId).toBe(null);
		expect(r.list.legacyRowInProductionFilter).toBe(false);
	}, 180000);

	it("moves a domain between environments of the same project and leaves delete unchanged", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.patchMove).toEqual({
			status: 200,
			environmentId: r.patchMove.environmentId,
			matchesStaging: true,
			environmentName: "Staging",
			wwwRedirect: false,
		});
		expect(r.patchCrossProject).toEqual({ status: 400 });
		expect(r.patchUnknownId).toEqual({ status: 400 });
		expect(r.patchSlugMove).toEqual({
			status: 200,
			environmentId: r.patchSlugMove.environmentId,
			matchesProduction: true,
		});
		expect(r.delete).toEqual({ status: 200, gone: true, remaining: 6 });
	}, 180000);
});
