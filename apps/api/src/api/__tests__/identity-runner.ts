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

const expectThrows = async (fn: () => Promise<unknown>, name: string): Promise<string> => {
	try {
		await fn();
		return `NO_THROW:${name}`;
	} catch (error) {
		return (error as Error).name;
	}
};

try {
	const { initAuth } = await import("../../utils/auth");
	initAuth("identity-runner-jwt-secret");
	const { authRoutes } = await import("../auth/index");
	const {
		acceptInvitation,
		addTeamMember,
		createInvitation,
		createLocalUser,
		createTeam,
		deleteTeam,
		findOrCreatePamUser,
		getInvitationByToken,
		getTeamById,
		getUserByUsername,
		listTeamMembers,
		listTeams,
		listTeamsForUser,
		removeTeamMember,
		revokeInvitation,
		updateTeam,
		updateTeamMemberRole,
		verifyLocalUser,
	} = await import("../../db/repo");

	await applyMigrations();
	await cleanup();

	const results: any = {};

	const root = await findOrCreatePamUser("Root");
	const rootAgain = await findOrCreatePamUser("ROOT");
	const worker = await findOrCreatePamUser("worker");
	results.bootstrap = {
		firstRole: root.instanceRole,
		caseInsensitive: rootAgain.id === root.id,
		secondRole: worker.instanceRole,
		byUsername: (await getUserByUsername("ROOT"))?.id === root.id,
		missingUser: (await getUserByUsername("nope")) === null,
	};

	const devone = await createLocalUser({
		username: "devone",
		password: "password123",
		displayName: "Dev One",
	});
	const devoneRow = await pool.query("SELECT password_hash, auth_provider FROM users WHERE id = $1", [devone.id]);
	results.localUsers = {
		username: devone.username,
		role: devone.instanceRole,
		provider: devoneRow.rows[0].auth_provider,
		argon2id: String(devoneRow.rows[0].password_hash).startsWith("$argon2id$"),
		verifyOk: (await verifyLocalUser("DEVONE", "password123"))?.id === devone.id,
		verifyBad: (await verifyLocalUser("devone", "wrong-password")) === null,
		pamNotLocal: (await verifyLocalUser("root", "password123")) === null,
	};

	const team = await createTeam({ name: "Platform Team" });
	results.teamCrud = {
		slug: team.slug,
		duplicateSlug: await expectThrows(() => createTeam({ name: "Other", slug: "platform-team" }), "dup"),
		invalidSlug: await expectThrows(() => createTeam({ name: "Bad", slug: "Invalid Slug" }), "invalid"),
		missingName: await expectThrows(() => createTeam({ name: "  " }), "name"),
		updatedName: (await updateTeam(team.id, { name: "Platform" }))?.name,
		missingTeam: (await getTeamById("team-missing")) === null,
		listed: (await listTeams()).some((t) => t.id === team.id),
	};

	const scratch = await createTeam({ name: "Scratch Team" });
	results.teamCrud.scratchDeleted = await deleteTeam(scratch.id);

	await addTeamMember(team.id, root.id, "owner");
	await addTeamMember(team.id, devone.id, "member");
	const members = await listTeamMembers(team.id);
	results.members = {
		count: members.length,
		usernames: members.map((m) => m.username).sort(),
		devoneRole: members.find((m) => m.userId === devone.id)?.role,
		duplicate: await expectThrows(() => addTeamMember(team.id, devone.id, "member"), "duplicate"),
		invalidRole: await expectThrows(() => addTeamMember(team.id, worker.id, "boss"), "role"),
		missingTeam: await expectThrows(() => addTeamMember("team-missing", worker.id, "member"), "team"),
	};

	results.ownerGuard = {
		removeLastOwner: await expectThrows(() => removeTeamMember(team.id, root.id), "remove"),
		demoteLastOwner: await expectThrows(() => updateTeamMemberRole(team.id, root.id, "member"), "demote"),
		stillOwner: (await listTeamMembers(team.id)).find((m) => m.userId === root.id)?.role,
	};

	await updateTeamMemberRole(team.id, devone.id, "admin");
	results.roleUpdates = {
		promoted: (await listTeamMembers(team.id)).find((m) => m.userId === devone.id)?.role,
		userTeams: await listTeamsForUser(devone.id),
		missingMember: (await updateTeamMemberRole(team.id, worker.id, "admin")) === null,
	};

	await addTeamMember(team.id, worker.id, "owner");
	results.ownerGuard.removeAfterSecondOwner = await removeTeamMember(team.id, root.id);
	results.roleUpdates.userTeamsAfterRemove = await listTeamsForUser(devone.id);

	const { invitation: inviteMain, rawToken: mainToken } = await createInvitation(
		team.id,
		"twice@example.com",
		"member",
		root.id,
	);
	const storedHash = await pool.query("SELECT token_hash FROM team_invitations WHERE id = $1", [inviteMain.id]);
	results.invitations = {
		rawPrefix: mainToken.slice(0, 4),
		hashedAtRest: /^[0-9a-f]{64}$/.test(storedHash.rows[0].token_hash) && storedHash.rows[0].token_hash !== mainToken,
		lookup: await getInvitationByToken(mainToken),
		emailLowercased: inviteMain.email,
		ownerRoleRefused: await expectThrows(() => createInvitation(team.id, "o@example.com", "owner", root.id), "role"),
		missingTeam: await expectThrows(() => createInvitation("team-missing", "o@example.com", "member", root.id), "team"),
		unknownToken: await getInvitationByToken("dqi_nonexistent"),
	};

	const { invitation: usedInvite, rawToken: usedToken } = await createInvitation(
		team.id,
		"used@example.com",
		"admin",
		root.id,
	);
	await acceptInvitation(usedInvite.id);
	results.invitations.singleUse = {
		firstAccept: true,
		secondAccept: await acceptInvitation(usedInvite.id),
		lookupAfterAccept: await getInvitationByToken(usedToken),
	};

	const { invitation: expiredInvite, rawToken: expiredToken } = await createInvitation(
		team.id,
		"expired@example.com",
		"member",
		root.id,
	);
	await pool.query("UPDATE team_invitations SET expires_at = now() - interval '1 hour' WHERE id = $1", [
		expiredInvite.id,
	]);
	results.invitations.expiredLookup = await getInvitationByToken(expiredToken);

	const { invitation: revokedInvite, rawToken: revokedToken } = await createInvitation(
		team.id,
		"revoked@example.com",
		"member",
		root.id,
	);
	await revokeInvitation(revokedInvite.id);
	results.invitations.revokedLookup = await getInvitationByToken(revokedToken);

	const handle = (path: string, init?: RequestInit) => authRoutes.handle(new Request(`http://localhost${path}`, init));
	const json = (res: Response) => res.json() as Promise<any>;
	const registerBody = (body: unknown) => ({
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});

	const valid = await createInvitation(team.id, "invitee@example.com", "member", root.id);
	const registerRes = await handle(
		"/auth/register",
		registerBody({
			invitationToken: valid.rawToken,
			username: "InvitedEv",
			password: "password123",
			displayName: "Invited Dev",
		}),
	);
	const registerJson = await json(registerRes);
	const sessionCookie =
		registerRes.headers
			.get("set-cookie")
			?.split(/,\s*/)
			.find((c) => c.startsWith("dequel_session=")) ?? "";
	const invitedRow = await pool.query("SELECT auth_provider, password_hash, instance_role FROM users WHERE id = $1", [
		registerJson.data?.userId,
	]);
	const invitedMembership = await pool.query("SELECT role FROM team_members WHERE user_id = $1", [
		registerJson.data?.userId,
	]);
	const acceptedAt = await pool.query("SELECT accepted_at FROM team_invitations WHERE id = $1", [valid.invitation.id]);

	results.register = {
		status: registerRes.status,
		data: registerJson.data,
		sessionCookie: sessionCookie.startsWith("dequel_session="),
		provider: invitedRow.rows[0]?.auth_provider,
		argon2id: String(invitedRow.rows[0]?.password_hash).startsWith("$argon2id$"),
		instanceRole: invitedRow.rows[0]?.instance_role,
		membershipRole: invitedMembership.rows[0]?.role,
		invitationAccepted: acceptedAt.rows[0]?.accepted_at !== null,
	};

	const meRes = await handle("/auth/me", { headers: { cookie: sessionCookie } });
	const meJson = await json(meRes);
	results.register.me = {
		status: meRes.status,
		authenticated: meJson.data?.authenticated,
		username: meJson.data?.username,
		userId: meJson.data?.userId,
		teams: meJson.data?.teams,
	};

	const reused = await handle(
		"/auth/register",
		registerBody({ invitationToken: valid.rawToken, username: "otherdev", password: "password123" }),
	);
	const unknown = await handle(
		"/auth/register",
		registerBody({ invitationToken: "dqi_unknown-token", username: "otherdev2", password: "password123" }),
	);
	const expiredRegister = await handle(
		"/auth/register",
		registerBody({ invitationToken: expiredToken, username: "otherdev3", password: "password123" }),
	);

	const takenInvite = await createInvitation(team.id, "taken@example.com", "member", root.id);
	const taken = await handle(
		"/auth/register",
		registerBody({ invitationToken: takenInvite.rawToken, username: "root", password: "password123" }),
	);
	const takenLookup = await getInvitationByToken(takenInvite.rawToken);

	const badNameInvite = await createInvitation(team.id, "badname@example.com", "member", root.id);
	const badName = await handle(
		"/auth/register",
		registerBody({ invitationToken: badNameInvite.rawToken, username: "ab", password: "password123" }),
	);
	const badNameLookup = await getInvitationByToken(badNameInvite.rawToken);

	const badPasswordInvite = await createInvitation(team.id, "badpass@example.com", "member", root.id);
	const badPassword = await handle(
		"/auth/register",
		registerBody({ invitationToken: badPasswordInvite.rawToken, username: "goodname", password: "pw" }),
	);
	const badPasswordLookup = await getInvitationByToken(badPasswordInvite.rawToken);

	const missing = await handle(
		"/auth/register",
		registerBody({ invitationToken: "", username: "somebody", password: "password123" }),
	);

	results.register.failures = {
		reused: { status: reused.status, message: (await json(reused)).message },
		unknown: { status: unknown.status, message: (await json(unknown)).message },
		expired: { status: expiredRegister.status, message: (await json(expiredRegister)).message },
		takenUsername: { status: taken.status, message: (await json(taken)).message, inviteStillValid: takenLookup.status },
		badUsername: { status: badName.status, inviteStillValid: badNameLookup.status },
		badPassword: { status: badPassword.status, inviteStillValid: badPasswordLookup.status },
		missingFields: { status: missing.status },
	};

	const localLogin = await handle(
		"/auth/login",
		registerBody({ username: "invitedev", password: "password123", local: true }),
	);
	const localLoginBad = await handle(
		"/auth/login",
		registerBody({ username: "invitedev", password: "wrong-password", local: true }),
	);
	results.register.localLogin = {
		status: localLogin.status,
		data: (await json(localLogin)).data,
		badPasswordStatus: localLoginBad.status,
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
