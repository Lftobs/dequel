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

const cleanup = async () => {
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
	const { initAuth } = await import("../../utils/auth");
	initAuth("team-management-runner-jwt-secret");
	const { authRoutes } = await import("../auth/index");
	const { teamsRoutes } = await import("../teams/index");
	const { teamMembersRoutes } = await import("../teams/members");
	const { teamInvitationsRoutes } = await import("../teams/invitations");
	const { usersRoutes } = await import("../users/index");
	const { addTeamMember, createLocalUser, createTeam, findOrCreatePamUser, getInvitationByToken, updateUser } =
		await import("../../db/repo");

	await applyMigrations();
	await cleanup();

	const results: any = {};

	const root = await findOrCreatePamUser("MgmtRoot");
	results.bootstrap = root.instanceRole;
	const instAdmin = await createLocalUser({
		username: "mgmtinstadmin",
		password: "password123",
		displayName: "Instance Admin",
	});
	const instAdminRow = await updateUser(instAdmin.id, { instanceRole: "admin" });
	const ownerA = await createLocalUser({
		username: "mgmtownera",
		password: "password123",
		displayName: "Owner A",
	});
	const adminA = await createLocalUser({ username: "mgmtadmina", password: "password123", displayName: "Admin A" });
	const memberA = await createLocalUser({ username: "mgmtmembera", password: "password123" });
	const memberB = await createLocalUser({ username: "mgmtmemberb", password: "password123" });
	const loner = await createLocalUser({ username: "mgmtloner", password: "password123" });

	const teamA = await createTeam({ name: "Mgmt Team A", slug: "mgmt-team-a" });
	const teamB = await createTeam({ name: "Mgmt Team B", slug: "mgmt-team-b" });
	await addTeamMember(teamA.id, ownerA.id, "owner");
	await addTeamMember(teamA.id, adminA.id, "admin");
	await addTeamMember(teamA.id, memberA.id, "member");
	await addTeamMember(teamB.id, memberB.id, "member");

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

	const rootTeams = (await json(await handle(teamsRoutes, root, "/teams"))).data;
	const memberATeams = (await json(await handle(teamsRoutes, memberA, "/teams"))).data;
	const memberBTeams = (await json(await handle(teamsRoutes, memberB, "/teams"))).data;
	const lonerTeams = (await json(await handle(teamsRoutes, loner, "/teams"))).data;
	results.listScoping = {
		adminSeesAll: rootTeams.some((t: any) => t.id === teamA.id) && rootTeams.some((t: any) => t.id === teamB.id),
		adminCallerRole: rootTeams.find((t: any) => t.id === teamA.id)?.callerRole,
		memberASlugs: memberATeams.map((t: any) => t.slug),
		memberARole: memberATeams.find((t: any) => t.id === teamA.id)?.callerRole,
		memberACount: memberATeams.find((t: any) => t.id === teamA.id)?.memberCount,
		memberBSlugs: memberBTeams.map((t: any) => t.slug),
		lonerSeesNone: lonerTeams.length === 0,
	};

	results.detail = {
		memberAStatus: (await handle(teamsRoutes, memberA, `/teams/${teamA.id}`)).status,
		memberACallerRole: (await json(await handle(teamsRoutes, memberA, `/teams/${teamA.id}`))).data.callerRole,
		memberBStatus: (await handle(teamsRoutes, memberB, `/teams/${teamA.id}`)).status,
		lonerStatus: (await handle(teamsRoutes, loner, `/teams/${teamA.id}`)).status,
		rootStatus: (await handle(teamsRoutes, root, `/teams/${teamA.id}`)).status,
		rootCallerRole: (await json(await handle(teamsRoutes, root, `/teams/${teamA.id}`))).data.callerRole,
		missingStatus: (await handle(teamsRoutes, root, "/teams/missing-team")).status,
	};

	const memberCreate = await handle(teamsRoutes, memberA, "/teams", postBody({ name: "Member Made" }));
	const createdRes = await handle(teamsRoutes, root, "/teams", postBody({ name: "Mgmt Team C" }));
	const createdTeam = (await json(createdRes)).data;
	const dupSlug = await handle(teamsRoutes, root, "/teams", postBody({ name: "Other", slug: "mgmt-team-a" }));
	const missingName = await handle(teamsRoutes, root, "/teams", postBody({}));
	results.create = {
		memberStatus: memberCreate.status,
		status: createdRes.status,
		slug: createdTeam?.slug,
		memberCount: createdTeam?.memberCount,
		callerRole: createdTeam?.callerRole,
		dupSlugStatus: dupSlug.status,
		missingNameStatus: missingName.status,
	};

	results.teamPatch = {
		adminStatus: (await handle(teamsRoutes, adminA, `/teams/${teamA.id}`, patchBody({ name: "Hack" }))).status,
		memberStatus: (await handle(teamsRoutes, memberA, `/teams/${teamA.id}`, patchBody({ name: "Hack" }))).status,
		ownerStatus: (await handle(teamsRoutes, ownerA, `/teams/${teamA.id}`, patchBody({ name: "Mgmt Team A2" }))).status,
		ownerName: (await json(await handle(teamsRoutes, ownerA, `/teams/${teamA.id}`))).data.name,
		rootStatus: (await handle(teamsRoutes, root, `/teams/${teamA.id}`, patchBody({ slug: "mgmt-team-a2" }))).status,
		dupSlugStatus: (await handle(teamsRoutes, root, `/teams/${teamA.id}`, patchBody({ slug: "mgmt-team-b" }))).status,
		missingStatus: (await handle(teamsRoutes, root, "/teams/missing-team", patchBody({ name: "X" }))).status,
	};

	results.teamDelete = {
		memberStatus: (await handle(teamsRoutes, memberA, `/teams/${createdTeam.id}`, deleteInit())).status,
		adminStatus: (await handle(teamsRoutes, adminA, `/teams/${teamA.id}`, deleteInit())).status,
		emptyStatus: (await handle(teamsRoutes, root, `/teams/${createdTeam.id}`, deleteInit())).status,
		missingStatus: (await handle(teamsRoutes, root, "/teams/missing-team", deleteInit())).status,
	};

	const membersList = (await json(await handle(teamMembersRoutes, memberA, `/teams/${teamA.id}/members`))).data;
	results.membersList = {
		status: (await handle(teamMembersRoutes, memberA, `/teams/${teamA.id}/members`)).status,
		usernames: membersList.map((m: any) => m.username).sort(),
		memberARole: membersList.find((m: any) => m.userId === memberA.id)?.role,
		memberADisplayName: membersList.find((m: any) => m.userId === memberA.id)?.displayName,
		outsiderStatus: (await handle(teamMembersRoutes, memberB, `/teams/${teamA.id}/members`)).status,
		lonerStatus: (await handle(teamMembersRoutes, loner, `/teams/${teamA.id}/members`)).status,
		rootStatus: (await handle(teamMembersRoutes, root, `/teams/${teamA.id}/members`)).status,
	};

	const teamD = await createTeam({ name: "Mgmt Team D", slug: "mgmt-team-d" });
	const ownerD = await createLocalUser({ username: "mgmtownerd", password: "password123", displayName: "Owner D" });
	await addTeamMember(teamD.id, ownerD.id, "owner");

	const promoteRes = await handle(
		teamMembersRoutes,
		ownerA,
		`/teams/${teamA.id}/members/${memberA.id}`,
		patchBody({ role: "admin" }),
	);
	results.memberRoles = {
		adminPatchStatus: (
			await handle(teamMembersRoutes, adminA, `/teams/${teamA.id}/members/${memberA.id}`, patchBody({ role: "admin" }))
		).status,
		ownerPromotes: promoteRes.status,
		promotedRole: (await json(promoteRes)).data?.role,
		invalidRoleStatus: (
			await handle(teamMembersRoutes, ownerA, `/teams/${teamA.id}/members/${adminA.id}`, patchBody({ role: "boss" }))
		).status,
		missingMemberStatus: (
			await handle(teamMembersRoutes, ownerA, `/teams/${teamA.id}/members/missing-user`, patchBody({ role: "admin" }))
		).status,
		lastOwnerDemoteStatus: (
			await handle(teamMembersRoutes, ownerD, `/teams/${teamD.id}/members/${ownerD.id}`, patchBody({ role: "member" }))
		).status,
		lastOwnerDemoteMessage: (
			await json(
				await handle(
					teamMembersRoutes,
					ownerD,
					`/teams/${teamD.id}/members/${ownerD.id}`,
					patchBody({ role: "member" }),
				),
			)
		).message,
		lastOwnerRemoveStatus: (
			await handle(teamMembersRoutes, ownerD, `/teams/${teamD.id}/members/${ownerD.id}`, deleteInit())
		).status,
		lastOwnerRemoveByAdminStatus: (
			await handle(teamMembersRoutes, root, `/teams/${teamD.id}/members/${ownerD.id}`, deleteInit())
		).status,
		missingRemoveStatus: (
			await handle(teamMembersRoutes, ownerA, `/teams/${teamA.id}/members/missing-user`, deleteInit())
		).status,
	};
	await addTeamMember(teamD.id, ownerA.id, "owner");
	results.memberRoles.removeWithSecondOwner = (
		await handle(teamMembersRoutes, root, `/teams/${teamD.id}/members/${ownerD.id}`, deleteInit())
	).status;

	const adminInvite = await handle(
		teamInvitationsRoutes,
		adminA,
		`/teams/${teamA.id}/invitations`,
		postBody({ email: "blocked@example.com", role: "member" }),
	);
	const inviteRes = await handle(
		teamInvitationsRoutes,
		ownerA,
		`/teams/${teamA.id}/invitations`,
		postBody({ email: "NewDev@Example.com", role: "member" }),
	);
	const invite = (await json(inviteRes)).data;
	const pendingList = (await json(await handle(teamInvitationsRoutes, adminA, `/teams/${teamA.id}/invitations`))).data;
	const badRoleInvite = await handle(
		teamInvitationsRoutes,
		ownerA,
		`/teams/${teamA.id}/invitations`,
		postBody({ email: "bad@example.com", role: "owner" }),
	);
	const missingEmailInvite = await handle(
		teamInvitationsRoutes,
		ownerA,
		`/teams/${teamA.id}/invitations`,
		postBody({}),
	);
	results.invitations = {
		adminBlockedStatus: adminInvite.status,
		createStatus: inviteRes.status,
		tokenPrefix: invite?.token?.slice(0, 4),
		expiresInDays: invite
			? Math.round((new Date(invite.expiresAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000))
			: null,
		pendingCount: pendingList.length,
		pendingEmail: pendingList[0]?.email,
		pendingInvitedByUsername: pendingList[0]?.invitedByUsername,
		tokenNotListed: !pendingList.some((i: any) => i.token),
		lonerListStatus: (await handle(teamInvitationsRoutes, loner, `/teams/${teamA.id}/invitations`)).status,
		badRoleStatus: badRoleInvite.status,
		missingEmailStatus: missingEmailInvite.status,
	};

	const registerRes = await authRoutes.handle(
		new Request(
			"http://localhost/auth/register",
			postBody({
				invitationToken: invite.token,
				username: "mgmtinvited",
				password: "password123",
				displayName: "Invited Dev",
			}),
		),
	);
	const registerJson = await json(registerRes);
	const membersAfterRegister = (await json(await handle(teamMembersRoutes, adminA, `/teams/${teamA.id}/members`))).data;
	const pendingAfterRegister = (
		await json(await handle(teamInvitationsRoutes, adminA, `/teams/${teamA.id}/invitations`))
	).data;
	const historyAfterRegister = (
		await json(await handle(teamInvitationsRoutes, adminA, `/teams/${teamA.id}/invitations?all=1`))
	).data;
	const reused = await authRoutes.handle(
		new Request(
			"http://localhost/auth/register",
			postBody({
				invitationToken: invite.token,
				username: "mgmtinvited2",
				password: "password123",
			}),
		),
	);
	results.register = {
		status: registerRes.status,
		userId: registerJson.data?.userId,
		joinedTeam: membersAfterRegister.some((m: any) => m.username === "mgmtinvited" && m.role === "member"),
		pendingAfterRegister: pendingAfterRegister.length,
		historyCount: historyAfterRegister.length,
		historyAccepted: historyAfterRegister[0]?.acceptedAt !== null,
		reuseStatus: reused.status,
	};

	const revokeInviteRes = await handle(
		teamInvitationsRoutes,
		ownerA,
		`/teams/${teamA.id}/invitations`,
		postBody({ email: "revoke@example.com", role: "admin" }),
	);
	const revokeInvite = (await json(revokeInviteRes)).data;
	const revokeByAdmin = await handle(
		teamInvitationsRoutes,
		adminA,
		`/invitations/${revokeInvite.invitationId}`,
		deleteInit(),
	);
	const revokeByOwner = await handle(
		teamInvitationsRoutes,
		ownerA,
		`/invitations/${revokeInvite.invitationId}`,
		deleteInit(),
	);
	results.revoke = {
		adminStatus: revokeByAdmin.status,
		ownerStatus: revokeByOwner.status,
		lookupAfterRevoke: await getInvitationByToken(revokeInvite.token),
		missingStatus: (await handle(teamInvitationsRoutes, ownerA, "/invitations/missing-invite", deleteInit())).status,
	};

	const memberListUsers = await handle(usersRoutes, memberA, "/users");
	const rootListUsers = await handle(usersRoutes, root, "/users");
	const rootList = (await json(rootListUsers)).data;
	const lonerRow = rootList.find((u: any) => u.id === loner.id);
	const memberARow = rootList.find((u: any) => u.id === memberA.id);
	results.usersList = {
		memberStatus: memberListUsers.status,
		status: rootListUsers.status,
		count: rootList.length,
		authProvider: lonerRow?.authProvider,
		instanceRole: lonerRow?.instanceRole,
		disabledAt: lonerRow?.disabledAt,
		rootTeamCount: rootList.find((u: any) => u.id === root.id)?.teamCount,
		memberATeamCount: memberARow?.teamCount,
	};

	const promoteUserRes = await handle(usersRoutes, root, `/users/${memberB.id}`, patchBody({ instanceRole: "admin" }));
	results.usersPatch = {
		promoteStatus: promoteUserRes.status,
		promotedRole: (await json(promoteUserRes)).data?.instanceRole,
		demoteLastOwnerStatus: (await handle(usersRoutes, root, `/users/${root.id}`, patchBody({ instanceRole: "member" })))
			.status,
		demoteLastOwnerMessage: (
			await json(await handle(usersRoutes, root, `/users/${root.id}`, patchBody({ instanceRole: "member" })))
		).message,
		disableLastOwnerStatus: (
			await handle(usersRoutes, instAdminRow, `/users/${root.id}`, patchBody({ disabled: true }))
		).status,
		disableLastOwnerMessage: (
			await json(await handle(usersRoutes, instAdminRow, `/users/${root.id}`, patchBody({ disabled: true })))
		).message,
		selfDisableStatus: (await handle(usersRoutes, root, `/users/${root.id}`, patchBody({ disabled: true }))).status,
		selfDisableMessage: (
			await json(await handle(usersRoutes, root, `/users/${root.id}`, patchBody({ disabled: true })))
		).message,
		disableLonerStatus: (await handle(usersRoutes, root, `/users/${loner.id}`, patchBody({ disabled: true }))).status,
		lonerDisabledAt: (await json(await handle(usersRoutes, root, "/users"))).data.find((u: any) => u.id === loner.id)
			?.disabledAt,
		reEnableStatus: (await handle(usersRoutes, root, `/users/${loner.id}`, patchBody({ disabled: false }))).status,
		lonerReEnabledAt: (await json(await handle(usersRoutes, root, "/users"))).data.find((u: any) => u.id === loner.id)
			?.disabledAt,
		missingStatus: (await handle(usersRoutes, root, "/users/missing-user", patchBody({ instanceRole: "admin" })))
			.status,
		invalidRoleStatus: (await handle(usersRoutes, root, `/users/${loner.id}`, patchBody({ instanceRole: "boss" })))
			.status,
		secondOwnerPromoteStatus: (
			await handle(usersRoutes, root, `/users/${memberB.id}`, patchBody({ instanceRole: "owner" }))
		).status,
		demoteWithSecondOwnerStatus: (
			await handle(usersRoutes, root, `/users/${root.id}`, patchBody({ instanceRole: "member" }))
		).status,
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
