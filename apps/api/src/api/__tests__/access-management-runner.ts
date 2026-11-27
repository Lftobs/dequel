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

try {
	const { projectAccessRoutes } = await import("../projects/access");
	const { projectsRoutes } = await import("../projects/index");
	const { teamsRoutes } = await import("../teams/index");
	const {
		addTeamMember,
		createEnvironment,
		createLocalUser,
		createProject,
		createTeam,
		findOrCreatePamUser,
		grantAccess,
		listAccess,
	} = await import("../../db/repo");
	const { ensureLocalServer } = await import("../../db/repo/servers");

	await applyMigrations();
	await cleanup();
	await ensureLocalServer();

	const results: any = {};

	const root = await findOrCreatePamUser("AccessMgmtRoot");
	const teamOwner = await createLocalUser({
		username: "amgmtowner",
		password: "password123",
		displayName: "Team Owner",
	});
	const teamAdmin = await createLocalUser({
		username: "amgmtadmin",
		password: "password123",
		displayName: "Team Admin",
	});
	const teamDev = await createLocalUser({ username: "amgmtdev", password: "password123" });
	const viewer = await createLocalUser({ username: "amgmtview", password: "password123", displayName: "Viewer User" });
	const envUser = await createLocalUser({ username: "amgmtenv", password: "password123" });
	const grantee = await createLocalUser({
		username: "amgmtgrantee",
		password: "password123",
		displayName: "Grantee A",
	});
	const outsider = await createLocalUser({ username: "amgmtout", password: "password123" });

	const teamA = await createTeam({ name: "Access Mgmt A", slug: "access-mgmt-a" });
	const teamB = await createTeam({ name: "Access Mgmt B", slug: "access-mgmt-b" });
	const teamC = await createTeam({ name: "Access Mgmt C", slug: "access-mgmt-c" });
	await addTeamMember(teamA.id, teamOwner.id, "owner");
	await addTeamMember(teamA.id, teamAdmin.id, "admin");
	await addTeamMember(teamA.id, teamDev.id, "member");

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
	const putBody = (body: unknown): RequestInit => ({
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	const deleteInit = (): RequestInit => ({ method: "DELETE" });

	const projAdminRes = await handle(
		projectsRoutes,
		root,
		"/projects",
		postBody({ name: "AccessMgmtAdminAssigned", teamId: teamA.id }),
	);
	const projAdmin = (await json(projAdminRes)).data;
	createdProjectIds.push(projAdmin?.id);
	const projMemberRes = await handle(
		projectsRoutes,
		teamDev,
		"/projects",
		postBody({ name: "AccessMgmtMemberRefused", teamId: teamA.id }),
	);
	const projMemberBody = await json(projMemberRes);
	const projTeamAdminRes = await handle(
		projectsRoutes,
		teamAdmin,
		"/projects",
		postBody({ name: "AccessMgmtTeamAdminAssigned", teamId: teamA.id }),
	);
	const projTeamAdmin = (await json(projTeamAdminRes)).data;
	createdProjectIds.push(projTeamAdmin?.id);
	const projUnknownTeamRes = await handle(
		projectsRoutes,
		root,
		"/projects",
		postBody({ name: "AccessMgmtUnknownTeam", teamId: "missing-team" }),
	);
	results.projectCreate = {
		adminStatus: projAdminRes.status,
		adminTeamId: projAdmin?.teamId,
		adminOwnerMatchesRoot: projAdmin?.ownerUserId === root.id,
		memberStatus: projMemberRes.status,
		memberMessage: projMemberBody.message,
		teamAdminStatus: projTeamAdminRes.status,
		teamAdminTeamId: projTeamAdmin?.teamId,
		unknownTeamStatus: projUnknownTeamRes.status,
	};

	const projAId = projAdmin?.id;
	const patchByDev = await handle(projectsRoutes, teamDev, `/projects/${projAId}`, patchBody({ teamId: teamB.id }));
	const patchByDevBody = await json(patchByDev);
	const patchWrongTeam = await handle(
		projectsRoutes,
		teamAdmin,
		`/projects/${projAId}`,
		patchBody({ teamId: teamB.id }),
	);
	const patchWrongTeamBody = await json(patchWrongTeam);
	const patchByOwner = await handle(projectsRoutes, teamOwner, `/projects/${projAId}`, patchBody({ teamId: teamB.id }));
	const patchByRoot = await handle(projectsRoutes, root, `/projects/${projAId}`, patchBody({ teamId: teamB.id }));
	const patchByRootBody = await json(patchByRoot);
	const patchUnknownTeam = await handle(
		projectsRoutes,
		root,
		`/projects/${projAId}`,
		patchBody({ teamId: "missing-team" }),
	);
	const patchClearTeam = await handle(projectsRoutes, root, `/projects/${projAId}`, patchBody({ teamId: null }));
	const patchClearTeamBody = await json(patchClearTeam);
	const patchRestoreTeam = await handle(projectsRoutes, root, `/projects/${projAId}`, patchBody({ teamId: teamA.id }));
	const patchRestoreTeamBody = await json(patchRestoreTeam);
	results.projectTeamPatch = {
		devStatus: patchByDev.status,
		devMessage: patchByDevBody.message,
		teamAdminWrongTeamStatus: patchWrongTeam.status,
		teamAdminWrongTeamMessage: patchWrongTeamBody.message,
		ownerWrongTeamStatus: patchByOwner.status,
		rootStatus: patchByRoot.status,
		rootTeamId: patchByRootBody.data?.teamId,
		unknownTeamStatus: patchUnknownTeam.status,
		clearStatus: patchClearTeam.status,
		clearedTeamId: patchClearTeamBody.data?.teamId,
		restoreStatus: patchRestoreTeam.status,
		restoredTeamId: patchRestoreTeamBody.data?.teamId,
	};

	const projPrivate = await createProject({
		name: "AccessMgmtPrivate",
		sourceType: "git",
		repoUrl: "https://github.com/test/access-mgmt-private.git",
		ownerUserId: root.id,
	});
	createdProjectIds.push(projPrivate.id);
	await grantAccess({ resourceType: "project", resourceId: projPrivate.id, userId: viewer.id, role: "viewer" });
	await grantAccess({ resourceType: "project", resourceId: projPrivate.id, userId: teamDev.id, role: "developer" });

	const teamSummaryRes = await handle(projectAccessRoutes, root, `/projects/${projAId}/access`);
	const teamSummary = (await json(teamSummaryRes)).data;
	const accessAsRootRes = await handle(projectAccessRoutes, root, `/projects/${projPrivate.id}/access`);
	const accessAsRoot = (await json(accessAsRootRes)).data;
	results.accessRead = {
		teamSummaryStatus: teamSummaryRes.status,
		teamSummary: teamSummary?.team,
		viewerStatus: (await handle(projectAccessRoutes, viewer, `/projects/${projPrivate.id}/access`)).status,
		developerStatus: (await handle(projectAccessRoutes, teamDev, `/projects/${projPrivate.id}/access`)).status,
		outsiderStatus: (await handle(projectAccessRoutes, outsider, `/projects/${projPrivate.id}/access`)).status,
		missingProjectStatus: (await handle(projectAccessRoutes, root, "/projects/missing-project/access")).status,
		privateTeam: accessAsRoot?.team,
		privateGrantCount: accessAsRoot?.grants?.length,
		privateGrantUsername: accessAsRoot?.grants?.find((g: any) => g.userId === viewer.id)?.username,
		privateGrantDisplayName: accessAsRoot?.grants?.find((g: any) => g.userId === viewer.id)?.displayName,
		privateGrantRole: accessAsRoot?.grants?.find((g: any) => g.userId === viewer.id)?.role,
	};

	const viewerPut = await handle(
		projectAccessRoutes,
		viewer,
		`/projects/${projPrivate.id}/access`,
		putBody({ grants: [{ userId: viewer.id, role: "admin" }] }),
	);
	const replaceRes = await handle(
		projectAccessRoutes,
		root,
		`/projects/${projPrivate.id}/access`,
		putBody({
			grants: [
				{ userId: teamDev.id, role: "developer" },
				{ userId: grantee.id, role: "viewer" },
			],
		}),
	);
	const replaceBody = await json(replaceRes);
	const unknownUserPut = await handle(
		projectAccessRoutes,
		root,
		`/projects/${projPrivate.id}/access`,
		putBody({ grants: [{ userId: "missing-user", role: "viewer" }] }),
	);
	const unknownUserPutBody = await json(unknownUserPut);
	const grantsAfterFailedPut = await listAccess("project", projPrivate.id);
	const invalidRolePut = await handle(
		projectAccessRoutes,
		root,
		`/projects/${projPrivate.id}/access`,
		putBody({ grants: [{ userId: grantee.id, role: "boss" }] }),
	);
	const nonArrayPut = await handle(
		projectAccessRoutes,
		root,
		`/projects/${projPrivate.id}/access`,
		putBody({ grants: "nope" }),
	);
	const duplicatePut = await handle(
		projectAccessRoutes,
		root,
		`/projects/${projPrivate.id}/access`,
		putBody({
			grants: [
				{ userId: grantee.id, role: "viewer" },
				{ userId: grantee.id, role: "admin" },
			],
		}),
	);
	const teamOwnerPut = await handle(
		projectAccessRoutes,
		teamOwner,
		`/projects/${projAId}/access`,
		putBody({ grants: [{ userId: teamDev.id, role: "developer" }] }),
	);
	results.accessReplace = {
		status: replaceRes.status,
		message: replaceBody.message,
		projectId: replaceBody.data?.projectId,
		grantCount: replaceBody.data?.grants?.length,
		grantUsernames: replaceBody.data?.grants?.map((g: any) => g.username).sort(),
		granteeDisplayName: replaceBody.data?.grants?.find((g: any) => g.userId === grantee.id)?.displayName,
		viewerGrantGone: !replaceBody.data?.grants?.some((g: any) => g.userId === viewer.id),
		unknownUserStatus: unknownUserPut.status,
		unknownUserMessage: unknownUserPutBody.message,
		grantsUnchangedAfterFailure: grantsAfterFailedPut.length === 2,
		invalidRoleStatus: invalidRolePut.status,
		nonArrayStatus: nonArrayPut.status,
		duplicateStatus: duplicatePut.status,
		viewerStatus: viewerPut.status,
		teamOwnerStatus: teamOwnerPut.status,
	};

	const staging = await createEnvironment(projPrivate.id, { name: "Mgmt Staging", slug: "mgmt-staging" });
	await grantAccess({ resourceType: "environment", resourceId: staging.id, userId: envUser.id, role: "developer" });

	const envAccessAsRootRes = await handle(
		projectAccessRoutes,
		root,
		`/projects/${projPrivate.id}/environments/${staging.id}/access`,
	);
	const envAccessAsRoot = (await json(envAccessAsRootRes)).data;
	const envAccessAsDev = await handle(
		projectAccessRoutes,
		envUser,
		`/projects/${projPrivate.id}/environments/${staging.id}/access`,
	);
	const envWrongProject = await handle(
		projectAccessRoutes,
		root,
		`/projects/${projAId}/environments/${staging.id}/access`,
	);
	const envReplaceRes = await handle(
		projectAccessRoutes,
		root,
		`/projects/${projPrivate.id}/environments/${staging.id}/access`,
		putBody({ grants: [{ userId: envUser.id, role: "admin" }] }),
	);
	const envReplace = (await json(envReplaceRes)).data;
	const envAccessAsAdmin = await handle(
		projectAccessRoutes,
		envUser,
		`/projects/${projPrivate.id}/environments/${staging.id}/access`,
	);
	const projectGrantsAfterEnvPut = await listAccess("project", projPrivate.id);
	const envUnknownUser = await handle(
		projectAccessRoutes,
		root,
		`/projects/${projPrivate.id}/environments/${staging.id}/access`,
		putBody({ grants: [{ userId: "missing-user", role: "viewer" }] }),
	);
	results.envAccess = {
		rootStatus: envAccessAsRootRes.status,
		environmentName: envAccessAsRoot?.environmentName,
		environmentId: envAccessAsRoot?.environmentId,
		grantCount: envAccessAsRoot?.grants?.length,
		developerStatus: envAccessAsDev.status,
		wrongProjectStatus: envWrongProject.status,
		replaceStatus: envReplaceRes.status,
		replacedRole: envReplace?.grants?.[0]?.role,
		envAdminStatus: envAccessAsAdmin.status,
		projectGrantsUntouched: projectGrantsAfterEnvPut.length === 2,
		unknownUserStatus: envUnknownUser.status,
	};

	const projC = await createProject({
		name: "AccessMgmtTeamOwned",
		sourceType: "git",
		repoUrl: "https://github.com/test/access-mgmt-c.git",
		ownerUserId: root.id,
		teamId: teamC.id,
	});
	createdProjectIds.push(projC.id);
	const deleteOwnedTeam = await handle(teamsRoutes, root, `/teams/${teamC.id}`, deleteInit());
	const deleteOwnedTeamBody = await json(deleteOwnedTeam);
	const clearTeamRes = await handle(projectsRoutes, root, `/projects/${projC.id}`, patchBody({ teamId: null }));
	const deleteClearedTeam = await handle(teamsRoutes, root, `/teams/${teamC.id}`, deleteInit());
	const deleteTeamB = await handle(teamsRoutes, root, `/teams/${teamB.id}`, deleteInit());
	results.teamDeleteWithProjects = {
		ownedStatus: deleteOwnedTeam.status,
		ownedMessage: deleteOwnedTeamBody.message,
		clearStatus: clearTeamRes.status,
		clearedStatus: deleteClearedTeam.status,
		emptyTeamBStatus: deleteTeamB.status,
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
