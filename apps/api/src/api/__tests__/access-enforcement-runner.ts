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
const createdDeploymentIds: string[] = [];

const cleanup = async () => {
	await pool.query(`DELETE FROM deployments WHERE id = ANY($1::text[])`, [createdDeploymentIds]);
	for (const projectId of createdProjectIds) {
		await pool.query(`DELETE FROM deployments WHERE project_id = $1`, [projectId]);
		await pool.query(`DELETE FROM domains WHERE project_id = $1`, [projectId]);
		await pool.query(`DELETE FROM environment_variables WHERE project_id = $1`, [projectId]);
		await pool.query(`DELETE FROM environments WHERE project_id = $1`, [projectId]);
		await pool.query(`DELETE FROM projects WHERE id = $1`, [projectId]);
	}
	await pool.query("DELETE FROM resource_access");
	await pool.query("DELETE FROM team_invitations");
	await pool.query("DELETE FROM team_members");
	await pool.query("DELETE FROM teams");
	await pool.query("DELETE FROM users");
};

const applyMigrations = async () => {
	const usersTable = await pool.query(
		`SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users'`,
	);
	if ((usersTable.rowCount ?? 0) === 0) {
		const sql44 = await readFile(join(import.meta.dir, "../../db/migrations/0044_wave2_teams.sql"), "utf8");
		await pool.query(sql44);
	}
	const sql45 = await readFile(join(import.meta.dir, "../../db/migrations/0045_wave2_totp.sql"), "utf8");
	await pool.query(sql45);
};

const trackDeployment = (deployment: { id: string } | null | undefined) => {
	if (deployment?.id) createdDeploymentIds.push(deployment.id);
	return deployment;
};

try {
	const { initAuth, signAccessToken } = await import("../../utils/auth");
	initAuth("access-runner-jwt-secret");
	const { Elysia } = await import("elysia");
	const { authMiddleware } = await import("../auth-middleware");
	const { deploymentsRoutes } = await import("../deployments/index");
	const { domainsRoutes } = await import("../domains/index");
	const { environmentsRoutes } = await import("../environments/index");
	const { envVarsRoutes } = await import("../env-vars/index");
	const { projectAutomationRoutes } = await import("../projects/automation");
	const { projectComposeRoutes } = await import("../projects/compose");
	const { projectsRoutes } = await import("../projects/index");
	const { ok } = await import("../response");
	const {
		addTeamMember,
		createEnvironment,
		createLocalUser,
		createProject,
		createTeam,
		findOrCreatePamUser,
		getOrCreateProductionEnvironment,
		grantAccess,
	} = await import("../../db/repo");
	const { createDeployment } = await import("../../db/repo/deployments");
	const { ensureLocalServer } = await import("../../db/repo/servers");

	await applyMigrations();
	await cleanup();
	await ensureLocalServer();

	const results: any = {};

	const root = await findOrCreatePamUser("AccessRoot");
	const devUser = await createLocalUser({ username: "accessdev", password: "password123", displayName: "Access Dev" });
	const viewUser = await createLocalUser({ username: "accessview", password: "password123" });
	const teamUser = await createLocalUser({ username: "accessteam", password: "password123" });
	const envUser = await createLocalUser({ username: "accessenv", password: "password123" });
	const outUser = await createLocalUser({ username: "accessout", password: "password123" });

	const team = await createTeam({ name: "Access Team" });
	await addTeamMember(team.id, root.id, "owner");
	await addTeamMember(team.id, teamUser.id, "member");

	const projGranted = await createProject({
		name: "AccessGranted",
		sourceType: "git",
		repoUrl: "https://github.com/test/access-granted.git",
		ownerUserId: root.id,
		tags: ["access-tag"],
	});
	const projTeam = await createProject({
		name: "AccessTeamProject",
		sourceType: "git",
		repoUrl: "https://github.com/test/access-team.git",
		ownerUserId: root.id,
		tags: ["access-team-tag"],
	});
	const projPrivate = await createProject({
		name: "AccessPrivate",
		sourceType: "git",
		repoUrl: "https://github.com/test/access-private.git",
		ownerUserId: root.id,
		tags: ["access-tag"],
	});
	createdProjectIds.push(projGranted.id, projTeam.id, projPrivate.id);
	await pool.query(`UPDATE projects SET team_id = $1 WHERE id = $2`, [team.id, projTeam.id]);

	await grantAccess({ resourceType: "project", resourceId: projGranted.id, userId: devUser.id, role: "developer" });
	await grantAccess({ resourceType: "project", resourceId: projGranted.id, userId: viewUser.id, role: "viewer" });

	const stagingGranted = await createEnvironment(projGranted.id, { name: "Staging", slug: "staging" });
	const envTeam = await createEnvironment(projTeam.id, { name: "Team Staging", slug: "team-staging" });
	const stagingPrivate = await createEnvironment(projPrivate.id, { name: "Private Staging", slug: "private-staging" });
	await grantAccess({
		resourceType: "environment",
		resourceId: stagingPrivate.id,
		userId: envUser.id,
		role: "developer",
	});
	await getOrCreateProductionEnvironment(projGranted.id);

	const asUser = (user: unknown, path: string, init?: RequestInit) => {
		const req = new Request(`http://localhost${path}`, init);
		if (user) (req as any).dequelUser = user;
		return req;
	};
	const handle = (route: any, user: unknown, path: string, init?: RequestInit) =>
		route.handle(asUser(user, path, init));
	const json = (res: Response) => res.json() as Promise<any>;
	const postBody = (body: unknown): RequestInit => ({
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	const patchBody = (body: unknown): RequestInit => ({
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	const deleteInit = (): RequestInit => ({ method: "DELETE" });
	const deployForm = (user: unknown, fields: Record<string, string>) => {
		const form = new FormData();
		for (const [key, value] of Object.entries(fields)) form.set(key, value);
		return handle(deploymentsRoutes, user, "/deployments", { method: "POST", body: form });
	};
	const gitFields = (projectId: string, extra: Record<string, string> = {}): Record<string, string> => ({
		sourceType: "git",
		gitUrl: "https://github.com/test/access-granted.git",
		projectId,
		...extra,
	});

	const rootProjects = (await json(await handle(projectsRoutes, root, "/projects"))).data;
	const devProjects = (await json(await handle(projectsRoutes, devUser, "/projects"))).data;
	const teamProjects = (await json(await handle(projectsRoutes, teamUser, "/projects"))).data;
	const outProjects = (await json(await handle(projectsRoutes, outUser, "/projects"))).data;
	results.listFiltering = {
		adminSeesPrivate: rootProjects.some((p: any) => p.id === projPrivate.id),
		devSeesGranted: devProjects.some((p: any) => p.id === projGranted.id),
		devBlindToTeam: !devProjects.some((p: any) => p.id === projTeam.id),
		devBlindToPrivate: !devProjects.some((p: any) => p.id === projPrivate.id),
		teamSeesTeamProject: teamProjects.some((p: any) => p.id === projTeam.id),
		teamBlindToGranted: !teamProjects.some((p: any) => p.id === projGranted.id),
		outsiderSeesNoneOfOurs: !outProjects.some((p: any) => createdProjectIds.includes(p.id)),
	};

	results.projectRead = {
		viewerStatus: (await handle(projectsRoutes, viewUser, `/projects/${projGranted.id}`)).status,
		outsiderStatus: (await handle(projectsRoutes, outUser, `/projects/${projGranted.id}`)).status,
		outsiderMessage: (await json(await handle(projectsRoutes, outUser, `/projects/${projGranted.id}`))).message,
		adminPrivateStatus: (await handle(projectsRoutes, root, `/projects/${projPrivate.id}`)).status,
	};

	const devDeploy = await deployForm(devUser, gitFields(projGranted.id));
	const devDeployBody = await json(devDeploy);
	trackDeployment(devDeployBody.data);
	const envDeploy = await deployForm(envUser, gitFields(projPrivate.id, { environmentId: stagingPrivate.id }));
	trackDeployment((await json(envDeploy)).data);
	results.deploy = {
		developerStatus: devDeploy.status,
		viewerStatus: (await deployForm(viewUser, gitFields(projGranted.id))).status,
		outsiderStatus: (await deployForm(outUser, gitFields(projGranted.id))).status,
		outsiderMessage: (await json(await deployForm(outUser, gitFields(projGranted.id)))).message,
		envDeveloperStatus: envDeploy.status,
		envDeveloperDefaultEnvStatus: (await deployForm(envUser, gitFields(projPrivate.id))).status,
		memberProjectlessStatus: (
			await deployForm(devUser, { sourceType: "git", gitUrl: "https://github.com/test/access-granted.git" })
		).status,
	};

	const devDeploymentId = devDeployBody.data?.id;
	await pool.query(`UPDATE deployments SET status = 'inactive' WHERE id = $1`, [devDeploymentId]);
	const devRedeploy = await handle(deploymentsRoutes, devUser, `/deployments/${devDeploymentId}/redeploy`, {
		method: "POST",
	});
	trackDeployment((await json(devRedeploy)).data);

	results.deploymentGuards = {
		viewerDetailStatus: (await handle(deploymentsRoutes, viewUser, `/deployments/${devDeploymentId}`)).status,
		outsiderDetailStatus: (await handle(deploymentsRoutes, outUser, `/deployments/${devDeploymentId}`)).status,
		teamBlindDetailStatus: (await handle(deploymentsRoutes, teamUser, `/deployments/${devDeploymentId}`)).status,
		viewerRedeployStatus: (
			await handle(deploymentsRoutes, viewUser, `/deployments/${devDeploymentId}/redeploy`, { method: "POST" })
		).status,
		viewerCancelStatus: (
			await handle(deploymentsRoutes, viewUser, `/deployments/${devDeploymentId}/cancel`, { method: "POST" })
		).status,
		viewerDeleteStatus: (await handle(deploymentsRoutes, viewUser, `/deployments/${devDeploymentId}`, deleteInit()))
			.status,
		developerRedeployStatus: devRedeploy.status,
	};

	const teamDeployment = await createDeployment({
		projectId: projTeam.id,
		serverId: "local",
		sourceType: "git",
		sourceRef: "https://github.com/test/access-team.git",
	});
	trackDeployment(teamDeployment);

	const devDeployments = (await json(await handle(deploymentsRoutes, devUser, "/deployments"))).data;
	const teamDeployments = (await json(await handle(deploymentsRoutes, teamUser, "/deployments"))).data;
	const outDeployments = (await json(await handle(deploymentsRoutes, outUser, "/deployments"))).data;
	results.deploymentList = {
		devSeesGranted: devDeployments.items.some((d: any) => d.projectId === projGranted.id),
		devBlindToTeam: !devDeployments.items.some((d: any) => d.projectId === projTeam.id),
		devBlindToPrivate: !devDeployments.items.some((d: any) => d.projectId === projPrivate.id),
		teamSeesTeam: teamDeployments.items.some((d: any) => d.projectId === projTeam.id),
		teamBlindToGranted: !teamDeployments.items.some((d: any) => d.projectId === projGranted.id),
		outsiderTotal: outDeployments.total,
		outsiderBlindToGranted: !outDeployments.items.some((d: any) => createdProjectIds.includes(d.projectId)),
	};

	const byTagDev = await handle(projectAutomationRoutes, devUser, "/projects/by-tag/access-tag/deploy", postBody({}));
	const byTagDevBody = await json(byTagDev);
	for (const dep of byTagDevBody.data?.deployments ?? []) trackDeployment(dep);
	const byTagView = await handle(projectAutomationRoutes, viewUser, "/projects/by-tag/access-tag/deploy", postBody({}));
	const byTagViewBody = await json(byTagView);
	results.byTag = {
		status: byTagDev.status,
		devDeployments: byTagDevBody.data?.deployments?.length,
		devFailures: byTagDevBody.data?.failures,
		viewerFailures: byTagViewBody.data?.failures?.map((f: any) => f.error),
	};

	results.webhookToken = {
		developerStatus: (
			await handle(projectAutomationRoutes, devUser, `/projects/${projGranted.id}/webhook-token`, { method: "POST" })
		).status,
		viewerStatus: (
			await handle(projectAutomationRoutes, viewUser, `/projects/${projGranted.id}/webhook-token`, { method: "POST" })
		).status,
	};

	const postEnvVar = (user: unknown, body: unknown) =>
		handle(envVarsRoutes, user, `/projects/${projGranted.id}/env-vars`, postBody(body));
	const devVarRes = await postEnvVar(devUser, { key: "ACCESS_VAR", value: "secret-value" });
	const devVar = (await json(devVarRes)).data;
	results.envVars = {
		developerCreateStatus: devVarRes.status,
		viewerCreateStatus: (await postEnvVar(viewUser, { key: "NOPE", value: "x" })).status,
		outsiderCreateStatus: (await postEnvVar(outUser, { key: "NOPE", value: "x" })).status,
		viewerListStatus: (await handle(envVarsRoutes, viewUser, `/projects/${projGranted.id}/env-vars`)).status,
		developerPatchStatus: (
			await handle(envVarsRoutes, devUser, `/env-vars/${devVar?.id}`, patchBody({ value: "updated-value" }))
		).status,
		viewerPatchStatus: (await handle(envVarsRoutes, viewUser, `/env-vars/${devVar?.id}`, patchBody({ value: "nope" })))
			.status,
		viewerDeleteStatus: (await handle(envVarsRoutes, viewUser, `/env-vars/${devVar?.id}`, deleteInit())).status,
		developerRevealStatus: (await handle(envVarsRoutes, devUser, `/env-vars/${devVar?.id}/reveal`)).status,
		developerDeleteStatus: (await handle(envVarsRoutes, devUser, `/env-vars/${devVar?.id}`, deleteInit())).status,
	};

	const postDomain = (user: unknown, body: unknown) =>
		handle(domainsRoutes, user, `/projects/${projGranted.id}/domains`, postBody(body));
	const devDomainRes = await postDomain(devUser, { domain: "dev-access.example.com" });
	const devDomain = (await json(devDomainRes)).data;
	results.domains = {
		developerCreateStatus: devDomainRes.status,
		viewerCreateStatus: (await postDomain(viewUser, { domain: "viewer-access.example.com" })).status,
		outsiderCreateStatus: (await postDomain(outUser, { domain: "outsider-access.example.com" })).status,
		viewerListStatus: (await handle(domainsRoutes, viewUser, `/projects/${projGranted.id}/domains`)).status,
		viewerDetailStatus: (await handle(domainsRoutes, viewUser, `/domains/${devDomain?.id}`)).status,
		viewerPatchStatus: (await handle(domainsRoutes, viewUser, `/domains/${devDomain?.id}`, patchBody({ gzip: false })))
			.status,
		viewerDeleteStatus: (await handle(domainsRoutes, viewUser, `/domains/${devDomain?.id}`, deleteInit())).status,
	};

	const composeBody = { compose: "services:\n  web:\n    image: nginx:alpine\n    ports:\n      - 3000:80\n" };
	const composeDevRes = await handle(projectComposeRoutes, devUser, `/projects/${projGranted.id}/compose`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(composeBody),
	});
	trackDeployment((await json(composeDevRes)).data?.deployment);
	results.compose = {
		viewerReadStatus: (await handle(projectComposeRoutes, viewUser, `/projects/${projGranted.id}/compose`)).status,
		viewerPutStatus: (
			await handle(projectComposeRoutes, viewUser, `/projects/${projGranted.id}/compose`, {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(composeBody),
			})
		).status,
		developerPutStatus: composeDevRes.status,
	};

	results.environments = {
		teamMemberPatchStatus: (
			await handle(environmentsRoutes, teamUser, `/environments/${envTeam.id}`, patchBody({ name: "Team Staging v2" }))
		).status,
		viewerPatchStatus: (
			await handle(environmentsRoutes, viewUser, `/environments/${stagingGranted.id}`, patchBody({ name: "Nope" }))
		).status,
		envDeveloperPatchStatus: (
			await handle(environmentsRoutes, envUser, `/environments/${stagingPrivate.id}`, patchBody({ name: "Private v2" }))
		).status,
		outsiderPatchStatus: (
			await handle(environmentsRoutes, outUser, `/environments/${stagingGranted.id}`, patchBody({ name: "Nope" }))
		).status,
		developerDeleteStatus: (
			await handle(environmentsRoutes, devUser, `/environments/${stagingGranted.id}`, deleteInit())
		).status,
		developerDeleteMessage: (
			await json(await handle(environmentsRoutes, devUser, `/environments/${stagingGranted.id}`, deleteInit()))
		).message,
		adminDeleteStatus: (await handle(environmentsRoutes, root, `/environments/${envTeam.id}`, deleteInit())).status,
		teamMemberCreateStatus: (
			await handle(environmentsRoutes, teamUser, `/projects/${projTeam.id}/environments`, postBody({ name: "Review" }))
		).status,
		viewerCreateStatus: (
			await handle(environmentsRoutes, viewUser, `/projects/${projGranted.id}/environments`, postBody({ name: "Nope" }))
		).status,
	};

	results.projectMutation = {
		developerPatchStatus: (
			await handle(projectsRoutes, devUser, `/projects/${projGranted.id}`, patchBody({ description: "updated" }))
		).status,
		viewerPatchStatus: (
			await handle(projectsRoutes, viewUser, `/projects/${projGranted.id}`, patchBody({ description: "nope" }))
		).status,
		developerDeleteStatus: (await handle(projectsRoutes, devUser, `/projects/${projGranted.id}`, deleteInit())).status,
		developerDeleteMessage: (
			await json(await handle(projectsRoutes, devUser, `/projects/${projGranted.id}`, deleteInit()))
		).message,
	};

	const scratch = await createProject({ name: "AccessScratch", ownerUserId: root.id });
	createdProjectIds.push(scratch.id);
	results.projectMutation.adminDeleteStatus = (
		await handle(projectsRoutes, root, `/projects/${scratch.id}`, deleteInit())
	).status;

	const createdOwnedRes = await handle(projectsRoutes, devUser, "/projects", postBody({ name: "AccessDevOwned" }));
	const createdOwned = (await json(createdOwnedRes)).data;
	createdProjectIds.push(createdOwned?.id);
	results.projectOwnership = {
		status: createdOwnedRes.status,
		ownerUserId: createdOwned?.ownerUserId,
		matchesCreator: createdOwned?.ownerUserId === devUser.id,
		visibleToCreator: (await json(await handle(projectsRoutes, devUser, "/projects"))).data.some(
			(p: any) => p.id === createdOwned?.id,
		),
	};

	const surfaceApp = new Elysia({ prefix: "/api" })
		.use(authMiddleware)
		.get("/servers", () => ok([]))
		.get("/projects", () => ok([]))
		.get("/teams", () => ok([]))
		.post("/teams", () => ok([]))
		.get("/projects/:id/scaling", () => ok([]));
	const surfaceRequest = async (user: unknown, path: string, method = "GET") =>
		new Request(`http://localhost${path}`, {
			method,
			headers: { cookie: `dequel_session=${await signAccessToken((user as any).username, (user as any).id)}` },
		});
	const memberServers = await surfaceApp.handle(await surfaceRequest(teamUser, "/api/servers"));
	const memberServersBody = await json(memberServers);
	results.memberSurface = {
		memberServersStatus: memberServers.status,
		memberServersMessage: memberServersBody.message,
		memberProjectsStatus: (await surfaceApp.handle(await surfaceRequest(teamUser, "/api/projects"))).status,
		memberTeamsGetStatus: (await surfaceApp.handle(await surfaceRequest(teamUser, "/api/teams"))).status,
		memberTeamsPostStatus: (await surfaceApp.handle(await surfaceRequest(teamUser, "/api/teams", "POST"))).status,
		memberScalingStatus: (
			await surfaceApp.handle(await surfaceRequest(teamUser, `/api/projects/${projGranted.id}/scaling`))
		).status,
		adminServersStatus: (await surfaceApp.handle(await surfaceRequest(root, "/api/servers"))).status,
		anonymousStatus: (await surfaceApp.handle(new Request("http://localhost/api/servers"))).status,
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
