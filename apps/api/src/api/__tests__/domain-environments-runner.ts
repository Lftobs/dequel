import { mock } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { setDbProvider } from "../../db/db-provider";
import * as schema from "../../db/schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://dequel:dequel@localhost:5433/dequel";

const pool = new Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool, { schema });
setDbProvider(async () => db);

const fileUrl = (relPath: string) => new URL(relPath, import.meta.url).toString();

mock.module(fileUrl("../../utils/dns"), () => ({
	resolveServerIp: mock(() => Promise.resolve(null)),
	validateDomain: mock(() => Promise.resolve(false)),
	checkBaseDomainStatus: mock(() =>
		Promise.resolve({ ip: "127.0.0.1", baseDomain: "localhost", resolves: true, url: "http://localhost:80" }),
	),
}));
mock.module(fileUrl("../../utils/domain-verifier"), () => ({
	addToCaddyRoute: mock(() => Promise.resolve(true)),
	removeFromCaddyRoute: mock(() => Promise.resolve(true)),
}));

const createdProjectIds: string[] = [];

const cleanup = async () => {
	for (const projectId of createdProjectIds) {
		await pool.query(`DELETE FROM domains WHERE project_id = $1`, [projectId]);
		await pool.query(`DELETE FROM environment_variables WHERE project_id = $1`, [projectId]);
		await pool.query(`DELETE FROM environments WHERE project_id = $1`, [projectId]);
		await pool.query(`DELETE FROM projects WHERE id = $1`, [projectId]);
	}
};

const applyMigrations = async () => {
	const legacyColumn = await pool.query(
		`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'deployments' AND column_name = 'environment'`,
	);
	if ((legacyColumn.rowCount ?? 0) > 0) {
		const sql42 = await readFile(join(import.meta.dir, "../../db/migrations/0042_wave2_environments.sql"), "utf8");
		await pool.query(sql42);
	}
	const sql43 = await readFile(
		join(import.meta.dir, "../../db/migrations/0043_wave2_drop_legacy_environment.sql"),
		"utf8",
	);
	await pool.query(sql43);
};

const expectThrows = async (fn: () => Promise<unknown>): Promise<string> => {
	try {
		await fn();
		return "NO_THROW";
	} catch (error) {
		return (error as Error).name;
	}
};

try {
	const { domainsRoutes } = await import("../domains/index");
	const {
		createDomain,
		createEnvironment,
		createProject,
		getDomainById,
		getOrCreateProductionEnvironment,
		listDomains,
	} = await import("../../db/repo");

	await applyMigrations();
	await cleanup();

	const results: any = {};

	const project = await createProject({
		name: "DomainEnvironmentTest",
		sourceType: "git",
		repoUrl: "https://github.com/test/domain-environments.git",
	});
	createdProjectIds.push(project.id);
	const otherProject = await createProject({ name: "DomainEnvironmentOther" });
	createdProjectIds.push(otherProject.id);

	const production = await getOrCreateProductionEnvironment(project.id);
	const staging = await createEnvironment(project.id, { name: "Staging", slug: "staging" });
	const otherProduction = await getOrCreateProductionEnvironment(otherProject.id);

	const handle = (path: string, init?: RequestInit) =>
		domainsRoutes.handle(new Request(`http://localhost${path}`, init));
	const json = (res: Response) => res.json() as Promise<any>;
	const postDomain = (body: Record<string, unknown>) =>
		handle(`/projects/${project.id}/domains`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});

	const defaultRes = await json(await postDomain({ domain: "default.example.com" }));
	results.createDefault = {
		environmentId: defaultRes.data?.environmentId,
		matchesProduction: defaultRes.data?.environmentId === production.id,
		environmentName: defaultRes.data?.environmentName,
		environmentSlug: defaultRes.data?.environmentSlug,
	};

	const slugRes = await json(await postDomain({ domain: "staging-slug.example.com", environment: "staging" }));
	results.createSlug = {
		environmentId: slugRes.data?.environmentId,
		matchesStaging: slugRes.data?.environmentId === staging.id,
		environmentName: slugRes.data?.environmentName,
	};

	const idWinsRes = await json(
		await postDomain({
			domain: "staging-id.example.com",
			environmentId: staging.id,
			environment: "production",
		}),
	);
	results.createIdWins = {
		environmentId: idWinsRes.data?.environmentId,
		matchesStaging: idWinsRes.data?.environmentId === staging.id,
	};

	const unknownSlugRes = await json(await postDomain({ domain: "fallback.example.com", environment: "nope" }));
	results.createUnknownSlug = {
		environmentId: unknownSlugRes.data?.environmentId,
		matchesProduction: unknownSlugRes.data?.environmentId === production.id,
	};

	const crossProjectRes = await postDomain({ domain: "cross.example.com", environmentId: otherProduction.id });
	results.createCrossProject = { status: crossProjectRes.status };

	const unknownIdRes = await postDomain({ domain: "unknown.example.com", environmentId: "env-doma-missing" });
	results.createUnknownId = { status: unknownIdRes.status };

	const repoStaging = await createDomain({
		projectId: project.id,
		domain: "repo-staging.example.com",
		type: "custom",
		environmentId: staging.id,
	});
	const repoUnscoped = await createDomain({ projectId: project.id, domain: "repo-null.example.com", type: "custom" });
	results.repoCreate = {
		stagingMatch: repoStaging.environmentId === staging.id,
		unscopedEnvironmentId: repoUnscoped.environmentId,
		crossProjectError: await expectThrows(() =>
			createDomain({
				projectId: project.id,
				domain: "bad.example.com",
				type: "custom",
				environmentId: otherProduction.id,
			}),
		),
	};

	await pool.query(
		`INSERT INTO domains (id, project_id, domain, type, validation_status, ssl_status, environment_id, created_at, updated_at)
		 VALUES ('dom-doma-legacy', $1, 'legacy.example.com', 'custom', 'pending', 'pending', NULL, NOW(), NOW())`,
		[project.id],
	);

	const listAll = await json(await handle(`/projects/${project.id}/domains`));
	const listStagingById = await json(await handle(`/projects/${project.id}/domains?environmentId=${staging.id}`));
	const listStagingBySlug = await json(await handle(`/projects/${project.id}/domains?environment=staging`));
	const listProduction = await json(await handle(`/projects/${project.id}/domains?environmentId=${production.id}`));
	const listCrossProject = await handle(`/projects/${project.id}/domains?environmentId=${otherProduction.id}`);
	const listUnknownId = await handle(`/projects/${project.id}/domains?environmentId=env-doma-missing`);
	const repoUnfiltered = await listDomains(project.id);

	results.list = {
		allCount: listAll.data?.length,
		stagingByIdDomains: (listStagingById.data ?? []).map((d: any) => d.domain).sort(),
		stagingBySlugDomains: (listStagingBySlug.data ?? []).map((d: any) => d.domain).sort(),
		productionDomains: (listProduction.data ?? []).map((d: any) => d.domain).sort(),
		crossProjectStatus: listCrossProject.status,
		unknownIdStatus: listUnknownId.status,
		unfilteredRepoCount: repoUnfiltered.length,
		legacyRowEnvironmentId: (listAll.data ?? []).find((d: any) => d.domain === "legacy.example.com")?.environmentId,
		legacyRowInProductionFilter: (listProduction.data ?? []).some((d: any) => d.domain === "legacy.example.com"),
	};

	const patchMoveRes = await handle(`/domains/${defaultRes.data?.id}`, {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ environmentId: staging.id }),
	});
	const patchMoveBody = await json(patchMoveRes);
	results.patchMove = {
		status: patchMoveRes.status,
		environmentId: patchMoveBody.data?.environmentId,
		matchesStaging: patchMoveBody.data?.environmentId === staging.id,
		environmentName: patchMoveBody.data?.environmentName,
		wwwRedirect: patchMoveBody.data?.wwwRedirect,
	};

	const patchCrossRes = await handle(`/domains/${defaultRes.data?.id}`, {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ environmentId: otherProduction.id }),
	});
	results.patchCrossProject = { status: patchCrossRes.status };

	const patchUnknownRes = await handle(`/domains/${defaultRes.data?.id}`, {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ environmentId: "env-doma-missing" }),
	});
	results.patchUnknownId = { status: patchUnknownRes.status };

	const patchSlugRes = await handle(`/domains/${defaultRes.data?.id}`, {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ environment: "production" }),
	});
	const patchSlugBody = await json(patchSlugRes);
	results.patchSlugMove = {
		status: patchSlugRes.status,
		environmentId: patchSlugBody.data?.environmentId,
		matchesProduction: patchSlugBody.data?.environmentId === production.id,
	};

	const deleteRes = await handle(`/domains/${defaultRes.data?.id}`, { method: "DELETE" });
	results.delete = {
		status: deleteRes.status,
		gone: (await getDomainById(defaultRes.data?.id)) === null,
		remaining: (await listDomains(project.id)).length,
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
