import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/db/__tests__/environments-runner.ts"], {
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

describe("environment hierarchy", () => {
	it("createProject creates the default production environment and getOrCreateProductionEnvironment is idempotent", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.production).toEqual({
			slug: "production",
			name: "Production",
			branch: null,
			idempotent: true,
		});
		expect(r.createProject).toEqual({ environmentCount: 1, slug: "production", name: "Production" });
	}, 180000);

	it("validates and derives slugs, enforcing per-project uniqueness and the reserved production slug", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.create).toEqual({ slugDerived: "staging-eu", branch: "develop", projectId: "proj-env-1" });
		expect(r.slugValidation.invalidSlug).toBe("EnvironmentValidationError");
		expect(r.slugValidation.uppercaseSlug).toBe("EnvironmentValidationError");
		expect(r.slugValidation.missingName).toBe("EnvironmentValidationError");
		expect(r.slugValidation.reservedSlug).toBe("EnvironmentValidationError");
		expect(r.slugValidation.duplicateSlug).toBe("EnvironmentValidationError");
		expect(r.slugValidation.missingProject).toBe("EnvironmentValidationError");
		expect(r.update).toEqual({ name: "Staging", branch: "release", branchCleared: null });
	}, 180000);

	it("refuses to delete a project production environment and cascades deletion for others", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.productionDelete).toEqual({ errorName: "ProductionEnvironmentError", stillExists: true });
		expect(r.cascadeDelete).toEqual({
			deleted: true,
			deployments: 0,
			envVars: 0,
			domains: 0,
			envGone: true,
		});
		expect(r.missingDelete).toEqual({ deleted: false });
	}, 180000);

	it("serves environment routes and embeds environments in the project detail", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.routes.list).toMatchObject({ status: 200, count: 1, prodDeployments: 3 });
		expect(r.routes.listMissingProject).toEqual({ status: 404 });
		expect(r.routes.post).toMatchObject({ status: 201, slug: "preview-pr-5", branch: "pr-5" });
		expect(r.routes.postDuplicate).toEqual({ status: 400 });
		expect(r.routes.postInvalid).toEqual({ status: 400 });
		expect(r.routes.postMissingProject).toEqual({ status: 404 });
		expect(r.routes.patch).toMatchObject({ status: 200, name: "Preview", branch: null });
		expect(r.routes.patchMissing).toEqual({ status: 404 });
		expect(r.routes.detail).toMatchObject({ environments: 2, prod: { slug: "production", deploymentCount: 3 } });
		expect(r.routes.deleteProduction).toEqual({ status: 400 });
		expect(r.routes.deleteMissing).toEqual({ status: 404 });
		expect(r.routes.delete).toEqual({ status: 200 });
	}, 180000);
});
