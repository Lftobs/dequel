import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { setDbProvider } from "../db-provider";
import * as schema from "../schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://dequel:dequel@localhost:5433/dequel";

const pool = new Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool, { schema });
setDbProvider(async () => db);

const SEED_PROJECT_ID = "proj-env-1";
const createdProjectIds: string[] = [];

const cleanup = async () => {
	await pool.query(`DELETE FROM deployments WHERE project_id = $1`, [SEED_PROJECT_ID]);
	await pool.query(`DELETE FROM environment_variables WHERE project_id = $1`, [SEED_PROJECT_ID]);
	await pool.query(`DELETE FROM domains WHERE project_id = $1`, [SEED_PROJECT_ID]);
	await pool.query(`DELETE FROM environments WHERE project_id = $1`, [SEED_PROJECT_ID]);
	await pool.query(`DELETE FROM projects WHERE id = $1`, [SEED_PROJECT_ID]);
	for (const id of createdProjectIds) {
		await pool.query(`DELETE FROM deployments WHERE project_id = $1`, [id]);
		await pool.query(`DELETE FROM environment_variables WHERE project_id = $1`, [id]);
		await pool.query(`DELETE FROM domains WHERE project_id = $1`, [id]);
		await pool.query(`DELETE FROM environments WHERE project_id = $1`, [id]);
		await pool.query(`DELETE FROM projects WHERE id = $1`, [id]);
	}
};

const applyMigrations = async () => {
	const legacyColumn = await pool.query(
		`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'deployments' AND column_name = 'environment'`,
	);
	if ((legacyColumn.rowCount ?? 0) > 0) {
		const sql42 = await readFile(join(import.meta.dir, "../migrations/0042_wave2_environments.sql"), "utf8");
		await pool.query(sql42);
	}
	const sql43 = await readFile(join(import.meta.dir, "../migrations/0043_wave2_drop_legacy_environment.sql"), "utf8");
	await pool.query(sql43);
};

const seedProject = async () => {
	await pool.query(
		`INSERT INTO projects (id, name, source_type, created_at, updated_at) VALUES ($1, 'EnvHierarchySeed', 'git', NOW(), NOW()) ON CONFLICT (id) DO NOTHING`,
		[SEED_PROJECT_ID],
	);
};

const expectThrows = async (fn: () => Promise<unknown>, name: string): Promise<string> => {
	try {
		await fn();
		return `NO_THROW:${name}`;
	} catch (error) {
		return (error as Error).name;
	}
};

try {
	const { environmentsRoutes } = await import("../../api/environments/index");
	const {
		EnvironmentValidationError,
		ProductionEnvironmentError,
		createEnvironment,
		createProject,
		deleteEnvironment,
		getEnvironmentById,
		getOrCreateProductionEnvironment,
		listEnvironmentsByProject,
		updateEnvironment,
	} = await import("../repo");

	await applyMigrations();
	await cleanup();
	await seedProject();

	const results: any = {};

	const prod = await getOrCreateProductionEnvironment(SEED_PROJECT_ID);
	const prodAgain = await getOrCreateProductionEnvironment(SEED_PROJECT_ID);
	results.production = {
		slug: prod.slug,
		name: prod.name,
		branch: prod.branch,
		idempotent: prod.id === prodAgain.id,
	};

	await pool.query(
		`INSERT INTO deployments (id, project_id, source_type, source_ref, environment_id, created_at, updated_at)
		 VALUES ('dep-env-1', $1, 'git', 'main', $2, NOW(), NOW()),
		        ('dep-env-2', $1, 'git', 'main', $2, NOW(), NOW())`,
		[SEED_PROJECT_ID, prod.id],
	);

	const named = await createEnvironment(SEED_PROJECT_ID, { name: "Staging EU", branch: "develop" });
	results.create = {
		slugDerived: named.slug,
		branch: named.branch,
		projectId: named.projectId,
	};

	results.slugValidation = {
		invalidSlug: await expectThrows(
			() => createEnvironment(SEED_PROJECT_ID, { name: "Bad", slug: "-nope" }),
			"invalid",
		),
		uppercaseSlug: await expectThrows(
			() => createEnvironment(SEED_PROJECT_ID, { name: "Bad", slug: "Staging" }),
			"uppercase",
		),
		missingName: await expectThrows(() => createEnvironment(SEED_PROJECT_ID, { name: "  " }), "name"),
		reservedSlug: await expectThrows(
			() => createEnvironment(SEED_PROJECT_ID, { name: "Prod Copy", slug: "production" }),
			"reserved",
		),
		duplicateSlug: await expectThrows(
			() => createEnvironment(SEED_PROJECT_ID, { name: "Staging EU 2", slug: "staging-eu" }),
			"duplicate",
		),
		missingProject: await expectThrows(() => createEnvironment("proj-env-missing", { name: "Nope" }), "project"),
		errorNames: {
			invalid: EnvironmentValidationError.name,
			production: ProductionEnvironmentError.name,
		},
	};

	const updated = await updateEnvironment(named.id, { name: "Staging", branch: "release" });
	const branchCleared = await updateEnvironment(named.id, { branch: null });
	results.update = { name: updated?.name, branch: updated?.branch, branchCleared: branchCleared?.branch };

	await pool.query(
		`INSERT INTO environment_variables (id, project_id, key, value, environment_id, created_at, updated_at)
		 VALUES ('envvar-env-1', $1, 'API_KEY', 'secret', $2, NOW(), NOW())`,
		[SEED_PROJECT_ID, named.id],
	);
	await pool.query(
		`INSERT INTO domains (id, project_id, domain, environment_id, created_at, updated_at)
		 VALUES ('dom-env-1', $1, 'staging.example.com', $2, NOW(), NOW())`,
		[SEED_PROJECT_ID, named.id],
	);

	results.productionDelete = {
		errorName: await expectThrows(() => deleteEnvironment(prod.id), "production"),
		stillExists: Boolean(await getEnvironmentById(prod.id)),
	};

	results.cascadeDelete = {
		deleted: await deleteEnvironment(named.id),
		deployments: (await pool.query(`SELECT COUNT(*)::int AS n FROM deployments WHERE environment_id = $1`, [named.id]))
			.rows[0].n,
		envVars: (
			await pool.query(`SELECT COUNT(*)::int AS n FROM environment_variables WHERE environment_id = $1`, [named.id])
		).rows[0].n,
		domains: (await pool.query(`SELECT COUNT(*)::int AS n FROM domains WHERE environment_id = $1`, [named.id])).rows[0]
			.n,
		envGone: (await getEnvironmentById(named.id)) === null,
	};

	results.missingDelete = { deleted: await deleteEnvironment("env-env-missing") };

	const project = await createProject({ name: "EnvHierarchyTest" });
	createdProjectIds.push(project.id);
	const projectEnvs = await listEnvironmentsByProject(project.id);
	results.createProject = {
		environmentCount: projectEnvs.length,
		slug: projectEnvs[0]?.slug,
		name: projectEnvs[0]?.name,
	};

	await pool.query(
		`INSERT INTO deployments (id, project_id, source_type, source_ref, environment_id, created_at, updated_at)
		 VALUES ('dep-env-3', $1, 'git', 'main', $2, NOW(), NOW())`,
		[SEED_PROJECT_ID, prod.id],
	);

	const handle = async (path: string, init?: RequestInit) =>
		environmentsRoutes.handle(new Request(`http://localhost${path}`, init));
	const json = (res: Response) => res.json() as Promise<any>;

	const listRes = await handle(`/projects/${SEED_PROJECT_ID}/environments`);
	const listBody = await json(listRes);
	const listProd = listBody.data?.find((e: any) => e.slug === "production");
	const listMissing = await handle("/projects/proj-env-missing/environments");

	const postRes = await handle(`/projects/${SEED_PROJECT_ID}/environments`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ name: "Preview PR 5", branch: "pr-5" }),
	});
	const postBody = await json(postRes);

	const postDuplicate = await handle(`/projects/${SEED_PROJECT_ID}/environments`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ name: "Preview PR 5 again", slug: "preview-pr-5" }),
	});

	const postInvalid = await handle(`/projects/${SEED_PROJECT_ID}/environments`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ name: "Bad", slug: "Bad Slug" }),
	});

	const postMissingProject = await handle("/projects/proj-env-missing/environments", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ name: "Nope" }),
	});

	const patchRes = await handle(`/environments/${postBody.data.id}`, {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ name: "Preview", branch: null }),
	});
	const patchBody = await json(patchRes);

	const patchMissing = await handle("/environments/env-env-missing", {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ name: "Nope" }),
	});

	const { projectsRoutes } = await import("../../api/projects/index");
	const detail = await projectsRoutes
		.handle(new Request(`http://localhost/projects/${SEED_PROJECT_ID}`))
		.then((res: any) => res.json());
	const detailProd = detail.data?.environments?.find((e: any) => e.slug === "production");

	const delProduction = await handle(`/environments/${prod.id}`, { method: "DELETE" });
	const delMissing = await handle("/environments/env-env-missing", { method: "DELETE" });
	const delRes = await handle(`/environments/${postBody.data.id}`, { method: "DELETE" });

	results.routes = {
		list: { status: listRes.status, count: listBody.data?.length, prodDeployments: listProd?.deploymentCount },
		listMissingProject: { status: listMissing.status },
		post: { status: postRes.status, slug: postBody.data?.slug, branch: postBody.data?.branch },
		postDuplicate: { status: postDuplicate.status },
		postInvalid: { status: postInvalid.status },
		postMissingProject: { status: postMissingProject.status },
		patch: { status: patchRes.status, name: patchBody.data?.name, branch: patchBody.data?.branch },
		patchMissing: { status: patchMissing.status },
		deleteProduction: { status: delProduction.status },
		deleteMissing: { status: delMissing.status },
		delete: { status: delRes.status },
		detail: { environments: detail.data?.environments?.length, prod: detailProd },
	};

	console.log(JSON.stringify(results));
	await cleanup();
} catch (err: any) {
	console.error(err?.stack ?? String(err));
	await cleanup();
	process.exit(1);
} finally {
	await pool.end();
}
