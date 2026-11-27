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

const enqueuedDeploymentIds: string[] = [];

mock.module(fileUrl("../../orchestrator"), () => ({
	orchestrator: {
		enqueue: mock((deploymentId: string) => {
			enqueuedDeploymentIds.push(deploymentId);
		}),
	},
}));

const createdProjectIds: string[] = [];
const createdDeploymentIds: string[] = [];

const cleanup = async () => {
	await pool.query(`DELETE FROM deployments WHERE id = ANY($1::text[])`, [createdDeploymentIds]);
	for (const projectId of createdProjectIds) {
		await pool.query(`DELETE FROM deployments WHERE project_id = $1`, [projectId]);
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

const trackDeployment = (deployment: { id: string }) => {
	createdDeploymentIds.push(deployment.id);
	return deployment;
};

try {
	const { deploymentsRoutes } = await import("../../api/deployments/index");
	const { envVarsRoutes } = await import("../../api/env-vars/index");
	const { projectAutomationRoutes } = await import("../../api/projects/automation");
	const { projectComposeRoutes } = await import("../../api/projects/compose");
	const {
		createDeployment,
		createEnvironment,
		createProject,
		getDeploymentById,
		getOrCreateProductionEnvironment,
		listEnvironmentVariablesForDeploy,
		resolveDeploymentEnvironmentId,
	} = await import("../../db/repo");
	const { ensureLocalServer } = await import("../../db/repo/servers");

	await applyMigrations();
	await cleanup();
	await ensureLocalServer();

	const results: any = {};

	const project = await createProject({
		name: "DeploymentEnvironmentTest",
		sourceType: "git",
		repoUrl: "https://github.com/test/deployment-environments.git",
	});
	createdProjectIds.push(project.id);
	const otherProject = await createProject({ name: "DeploymentEnvironmentOther" });
	createdProjectIds.push(otherProject.id);
	const tagProject = await createProject({
		name: "DeploymentEnvironmentTagged",
		sourceType: "git",
		repoUrl: "https://github.com/test/tagged.git",
		tags: ["depenv-tag"],
	});
	createdProjectIds.push(tagProject.id);

	const production = await getOrCreateProductionEnvironment(project.id);
	const staging = await createEnvironment(project.id, { name: "Staging", slug: "staging" });
	const otherProduction = await getOrCreateProductionEnvironment(otherProject.id);

	const handle = (route: any, path: string, init?: RequestInit) =>
		route.handle(new Request(`http://localhost${path}`, init));
	const json = (res: Response) => res.json() as Promise<any>;

	const postDeploymentForm = (fields: Record<string, string>) => {
		const form = new FormData();
		for (const [key, value] of Object.entries(fields)) form.set(key, value);
		return handle(deploymentsRoutes, "/deployments", { method: "POST", body: form });
	};

	const gitFields = (extra: Record<string, string> = {}): Record<string, string> => ({
		sourceType: "git",
		gitUrl: "https://github.com/test/deployment-environments.git",
		projectId: project.id,
		...extra,
	});

	const defaultRes = trackDeployment(await (await json(await postDeploymentForm(gitFields()))).data);
	results.defaultProduction = {
		environmentId: defaultRes.environmentId,
		environmentName: defaultRes.environmentName,
		environmentSlug: defaultRes.environmentSlug,
		matchesProduction: defaultRes.environmentId === production.id,
	};

	const slugRes = trackDeployment(
		await (await json(await postDeploymentForm(gitFields({ environment: "staging" })))).data,
	);
	results.explicitSlug = {
		environmentId: slugRes.environmentId,
		matchesStaging: slugRes.environmentId === staging.id,
		environmentName: slugRes.environmentName,
	};

	const idWinsRes = trackDeployment(
		await (await json(await postDeploymentForm(gitFields({ environmentId: staging.id, environment: "production" }))))
			.data,
	);
	results.environmentIdWins = {
		environmentId: idWinsRes.environmentId,
		matchesStaging: idWinsRes.environmentId === staging.id,
	};

	const crossProjectRes = await postDeploymentForm(gitFields({ environmentId: otherProduction.id }));
	results.crossProjectEnvironmentId = { status: crossProjectRes.status };

	const unknownEnvRes = await postDeploymentForm(gitFields({ environmentId: "env-depenv-missing" }));
	results.unknownEnvironmentId = { status: unknownEnvRes.status };

	const orphanRes = trackDeployment(
		await (
			await json(
				await postDeploymentForm({
					sourceType: "git",
					gitUrl: "https://github.com/test/deployment-environments.git",
				}),
			)
		).data,
	);
	results.projectlessDeploy = {
		environmentId: orphanRes.environmentId,
	};

	const original = trackDeployment(
		await createDeployment({
			projectId: project.id,
			serverId: "local",
			sourceType: "git",
			sourceRef: "https://github.com/test/deployment-environments.git",
			environmentId: staging.id,
		}),
	);
	await pool.query(`UPDATE deployments SET status = 'inactive' WHERE id = $1`, [original.id]);
	const redeployRes = await handle(deploymentsRoutes, `/deployments/${original.id}/redeploy`, { method: "POST" });
	const redeployBody = await json(redeployRes);
	trackDeployment(redeployBody.data);
	results.redeployPreservesEnvironment = {
		status: redeployRes.status,
		environmentId: redeployBody.data?.environmentId,
		matchesStaging: redeployBody.data?.environmentId === staging.id,
	};

	await pool.query(
		`INSERT INTO deployments (id, project_id, source_type, source_ref, status, created_at, updated_at)
		 VALUES ('dep-depenv-legacy', $1, 'git', 'https://github.com/test/deployment-environments.git', 'inactive', NOW(), NOW())`,
		[project.id],
	);
	createdDeploymentIds.push("dep-depenv-legacy");
	const legacyRedeployRes = await handle(deploymentsRoutes, "/deployments/dep-depenv-legacy/redeploy", {
		method: "POST",
	});
	const legacyRedeployBody = await json(legacyRedeployRes);
	trackDeployment(legacyRedeployBody.data);
	results.redeployNullEnvironmentFallsBack = {
		status: legacyRedeployRes.status,
		environmentId: legacyRedeployBody.data?.environmentId,
		matchesProduction: legacyRedeployBody.data?.environmentId === production.id,
	};

	const webhookToken = (
		await pool.query(`SELECT deploy_webhook_token AS token FROM projects WHERE id = $1`, [project.id])
	).rows[0]?.token as string;
	const webhookDefaultRes = await handle(projectAutomationRoutes, `/webhooks/deploy/${webhookToken}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({}),
	});
	const webhookDefaultBody = await json(webhookDefaultRes);
	trackDeployment(webhookDefaultBody.data?.deployment);
	results.webhookDefault = {
		status: webhookDefaultRes.status,
		environmentId: webhookDefaultBody.data?.deployment?.environmentId,
		matchesProduction: webhookDefaultBody.data?.deployment?.environmentId === production.id,
	};

	const webhookSlugRes = await handle(projectAutomationRoutes, `/webhooks/deploy/${webhookToken}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ environment: "staging" }),
	});
	const webhookSlugBody = await json(webhookSlugRes);
	trackDeployment(webhookSlugBody.data?.deployment);
	results.webhookSlug = {
		status: webhookSlugRes.status,
		environmentId: webhookSlugBody.data?.deployment?.environmentId,
		matchesStaging: webhookSlugBody.data?.deployment?.environmentId === staging.id,
	};

	const byTagRes = await handle(projectAutomationRoutes, "/projects/by-tag/depenv-tag/deploy", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({}),
	});
	const byTagBody = await json(byTagRes);
	for (const dep of byTagBody.data?.deployments ?? []) trackDeployment(dep);
	const tagProduction = await getOrCreateProductionEnvironment(tagProject.id);
	results.byTag = {
		status: byTagRes.status,
		count: byTagBody.data?.deployments?.length,
		failures: byTagBody.data?.failures?.length,
		environmentId: byTagBody.data?.deployments?.[0]?.environmentId,
		matchesProduction: byTagBody.data?.deployments?.[0]?.environmentId === tagProduction.id,
	};

	const postEnvVar = (body: Record<string, unknown>) =>
		handle(envVarsRoutes, `/projects/${project.id}/env-vars`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});

	const stagingVar = await json(await postEnvVar({ key: "STAGING_ONLY", value: "s-value", environment: "staging" }));
	const prodVar = await json(await postEnvVar({ key: "PROD_ONLY", value: "p-value", environmentId: production.id }));
	const crossVarRes = await postEnvVar({ key: "BAD", value: "x", environmentId: otherProduction.id });

	const listAll = await json(await handle(envVarsRoutes, `/projects/${project.id}/env-vars`));
	const listLegacySlug = await json(
		await handle(envVarsRoutes, `/projects/${project.id}/env-vars?environment=staging`),
	);
	const listByStagingId = await json(
		await handle(envVarsRoutes, `/projects/${project.id}/env-vars?environmentId=${staging.id}`),
	);
	const listByProdId = await json(
		await handle(envVarsRoutes, `/projects/${project.id}/env-vars?environmentId=${production.id}`),
	);
	results.envVars = {
		stagingVarEnvironmentId: stagingVar.data?.environmentId,
		stagingVarMatches: stagingVar.data?.environmentId === staging.id,
		prodVarEnvironmentId: prodVar.data?.environmentId,
		prodVarMatches: prodVar.data?.environmentId === production.id,
		crossVarStatus: crossVarRes.status,
		allKeys: (listAll.data ?? []).map((v: any) => v.key).sort(),
		legacySlugKeys: (listLegacySlug.data ?? []).map((v: any) => v.key),
		stagingIdKeys: (listByStagingId.data ?? []).map((v: any) => v.key),
		prodIdKeys: (listByProdId.data ?? []).map((v: any) => v.key),
	};

	await pool.query(
		`INSERT INTO deployments (id, project_id, source_type, source_ref, status, created_at, updated_at)
		 VALUES ('dep-depenv-null-env', $1, 'git', 'https://github.com/test/deployment-environments.git', 'failed', NOW(), NOW())`,
		[project.id],
	);
	createdDeploymentIds.push("dep-depenv-null-env");
	const legacyRow = await getDeploymentById("dep-depenv-null-env");
	const fallbackEnvironmentId = await resolveDeploymentEnvironmentId(project.id, legacyRow?.environmentId ?? null);
	const fallbackVars = await listEnvironmentVariablesForDeploy(project.id, fallbackEnvironmentId ?? undefined);
	results.legacyNullRowFallback = {
		rowEnvironmentId: legacyRow?.environmentId,
		rowEnvironmentSlug: legacyRow?.environmentSlug,
		resolvedId: fallbackEnvironmentId,
		matchesProduction: fallbackEnvironmentId === production.id,
		varKeys: fallbackVars.map((v) => v.key),
	};

	const composeBody = {
		compose: "services:\n  web:\n    image: nginx:alpine\n    ports:\n      - 3000:80\n",
	};
	const composeDefaultRes = await handle(projectComposeRoutes, `/projects/${project.id}/compose`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(composeBody),
	});
	const composeDefaultBody = await json(composeDefaultRes);
	trackDeployment(composeDefaultBody.data?.deployment);

	const composeStagingRes = await handle(projectComposeRoutes, `/projects/${project.id}/compose`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ ...composeBody, environmentId: staging.id }),
	});
	const composeStagingBody = await json(composeStagingRes);
	trackDeployment(composeStagingBody.data?.deployment);
	results.composeDeploys = {
		defaultStatus: composeDefaultRes.status,
		defaultEnvironmentId: composeDefaultBody.data?.deployment?.environmentId,
		defaultMatchesProduction: composeDefaultBody.data?.deployment?.environmentId === production.id,
		stagingStatus: composeStagingRes.status,
		stagingEnvironmentId: composeStagingBody.data?.deployment?.environmentId,
		stagingMatches: composeStagingBody.data?.deployment?.environmentId === staging.id,
	};

	results.dispatch = {
		enqueued: enqueuedDeploymentIds.length,
		allTracked: enqueuedDeploymentIds.every((id) => createdDeploymentIds.includes(id)),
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
