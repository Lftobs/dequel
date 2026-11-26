import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/deployment-environments-runner.ts"], {
		cwd: `${import.meta.dir}/../../..`,
		timeout: 60000,
		env: {
			...process.env,
			TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://dequel:dequel@localhost:5433/dequel",
			WORKSPACE_ROOT: process.env.WORKSPACE_ROOT ?? "/tmp/opencode/dequel-deploy-env-workspace",
		},
	});

const parse = (stdout: string) => {
	const lines = stdout.trim().split("\n");
	return JSON.parse(lines[lines.length - 1]);
};

describe("deployment environment scoping", () => {
	it("defaults deploy creation to the project production environment and joins environment fields", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.defaultProduction).toEqual({
			environmentId: r.defaultProduction.environmentId,
			environmentText: "production",
			environmentName: "Production",
			environmentSlug: "production",
			matchesProduction: true,
		});
		expect(r.explicitSlug).toMatchObject({ matchesStaging: true, environmentName: "Staging" });
		expect(r.environmentIdWins).toEqual({
			environmentId: r.environmentIdWins.environmentId,
			matchesStaging: true,
			environmentText: "staging",
		});
	}, 60000);

	it("rejects unknown or cross-project environment ids and keeps project-less deploys unscoped", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.crossProjectEnvironmentId).toEqual({ status: 400 });
		expect(r.unknownEnvironmentId).toEqual({ status: 400 });
		expect(r.projectlessDeploy).toEqual({ environmentId: null, environmentText: null });
	}, 60000);

	it("preserves the environment on redeploy and resolves legacy slug-only rows", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.redeployPreservesEnvironment).toEqual({
			status: 200,
			environmentId: r.redeployPreservesEnvironment.environmentId,
			matchesStaging: true,
		});
		expect(r.redeployLegacySlugResolves).toEqual({
			status: 200,
			environmentId: r.redeployLegacySlugResolves.environmentId,
			matchesStaging: true,
		});
	}, 60000);

	it("scopes webhook and by-tag deploys to the requested or production environment", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.webhookDefault).toEqual({
			status: 200,
			environmentId: r.webhookDefault.environmentId,
			matchesProduction: true,
		});
		expect(r.webhookSlug).toEqual({
			status: 200,
			environmentId: r.webhookSlug.environmentId,
			matchesStaging: true,
		});
		expect(r.byTag).toEqual({
			status: 200,
			count: 1,
			failures: 0,
			environmentId: r.byTag.environmentId,
			matchesProduction: true,
		});
	}, 60000);

	it("keys env var routes by environment id while honoring the legacy slug parameter", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.envVars.stagingVarMatches).toBe(true);
		expect(r.envVars.prodVarMatches).toBe(true);
		expect(r.envVars.crossVarStatus).toBe(400);
		expect(r.envVars.allKeys).toEqual(["PROD_ONLY", "STAGING_ONLY"]);
		expect(r.envVars.legacySlugKeys).toEqual(["STAGING_ONLY"]);
		expect(r.envVars.stagingIdKeys).toEqual(["STAGING_ONLY"]);
		expect(r.envVars.prodIdKeys).toEqual(["PROD_ONLY"]);
	}, 60000);

	it("falls back to the production environment for legacy rows with a null environment id", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.legacyNullRowFallback.rowEnvironmentId).toBe(null);
		expect(r.legacyNullRowFallback.rowEnvironmentSlug).toBe(null);
		expect(r.legacyNullRowFallback.matchesProduction).toBe(true);
		expect(r.legacyNullRowFallback.varKeys).toEqual(["PROD_ONLY"]);
		expect(r.dispatch.allTracked).toBe(true);
		expect(r.dispatch.enqueued).toBeGreaterThanOrEqual(10);
	}, 60000);

	it("scopes compose deployments to the resolved environment id", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.composeDeploys.defaultStatus).toBe(200);
		expect(r.composeDeploys.defaultMatchesProduction).toBe(true);
		expect(r.composeDeploys.stagingStatus).toBe(200);
		expect(r.composeDeploys.stagingMatches).toBe(true);
	}, 60000);
});
