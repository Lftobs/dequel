import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/identity-runner.ts"], {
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

describe("identity foundation", () => {
	it("PAM users find-or-create with owner bootstrap and local users verify argon2id", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.bootstrap).toEqual({
			firstRole: "owner",
			caseInsensitive: true,
			secondRole: "member",
			byUsername: true,
			missingUser: true,
		});
		expect(r.localUsers).toMatchObject({
			username: "devone",
			role: "member",
			provider: "local",
			argon2id: true,
			verifyOk: true,
			verifyBad: true,
			pamNotLocal: true,
		});
	}, 180000);

	it("teams validate slugs and support full crud", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.teamCrud).toMatchObject({
			slug: "platform-team",
			duplicateSlug: "TeamValidationError",
			invalidSlug: "TeamValidationError",
			missingName: "TeamValidationError",
			updatedName: "Platform",
			missingTeam: true,
			listed: true,
			scratchDeleted: true,
		});
	}, 180000);

	it("memberships enforce roles, duplicates, and the last team owner", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.members).toMatchObject({
			count: 2,
			usernames: ["devone", "root"],
			devoneRole: "member",
			duplicate: "TeamValidationError",
			invalidRole: "TeamValidationError",
			missingTeam: "TeamValidationError",
		});
		expect(r.ownerGuard).toEqual({
			removeLastOwner: "LastTeamOwnerError",
			demoteLastOwner: "LastTeamOwnerError",
			stillOwner: "owner",
			removeAfterSecondOwner: true,
		});
		expect(r.roleUpdates).toMatchObject({
			promoted: "admin",
			missingMember: true,
		});
		expect(r.roleUpdates.userTeams).toEqual([
			{ id: expect.any(String), name: "Platform", slug: "platform-team", role: "admin" },
		]);
	}, 180000);

	it("invitations are hashed at rest, single-use, expirable, and revocable", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.invitations.rawPrefix).toBe("dqi_");
		expect(r.invitations.hashedAtRest).toBe(true);
		expect(r.invitations.emailLowercased).toBe("twice@example.com");
		expect(r.invitations.lookup.status).toBe("valid");
		expect(r.invitations.lookup.invitation).toMatchObject({ teamId: expect.any(String), role: "member" });
		expect(r.invitations.ownerRoleRefused).toBe("TeamValidationError");
		expect(r.invitations.missingTeam).toBe("TeamValidationError");
		expect(r.invitations.unknownToken).toEqual({ status: "not_found" });
		expect(r.invitations.singleUse).toEqual({
			firstAccept: true,
			secondAccept: false,
			lookupAfterAccept: { status: "used" },
		});
		expect(r.invitations.expiredLookup).toEqual({ status: "expired" });
		expect(r.invitations.revokedLookup).toEqual({ status: "not_found" });
	}, 180000);

	it("register creates the local user, joins the team, and issues a session", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.register.status).toBe(200);
		expect(r.register.me.userId).toBe(r.register.data.userId);
		expect(r.register.data).toMatchObject({
			username: "invitedev",
			userId: expect.any(String),
			instanceRole: "member",
			teamRole: "member",
			expiresIn: 900,
		});
		expect(typeof r.register.data.teamId).toBe("string");
		expect(r.register.sessionCookie).toBe(true);
		expect(r.register.provider).toBe("local");
		expect(r.register.argon2id).toBe(true);
		expect(r.register.instanceRole).toBe("member");
		expect(r.register.membershipRole).toBe("member");
		expect(r.register.invitationAccepted).toBe(true);
		expect(r.register.me).toMatchObject({
			status: 200,
			authenticated: true,
			username: "invitedev",
			teams: [{ id: expect.any(String), name: "Platform", slug: "platform-team", role: "member" }],
		});
	}, 180000);

	it("register refuses used, unknown, and expired tokens without burning invitations on bad input", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.register.failures.reused).toEqual({ status: 410, message: "Invitation already used" });
		expect(r.register.failures.unknown).toEqual({ status: 404, message: "Invitation not found" });
		expect(r.register.failures.expired).toEqual({ status: 410, message: "Invitation expired" });
		expect(r.register.failures.takenUsername).toMatchObject({ status: 400, inviteStillValid: "valid" });
		expect(r.register.failures.badUsername).toEqual({ status: 400, inviteStillValid: "valid" });
		expect(r.register.failures.badPassword).toEqual({ status: 400, inviteStillValid: "valid" });
		expect(r.register.failures.missingFields).toEqual({ status: 400 });
	}, 180000);

	it("registered users can log in locally and wrong passwords are refused", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.register.localLogin.status).toBe(200);
		expect(r.register.localLogin.data).toMatchObject({
			username: "invitedev",
			instanceRole: "member",
			expiresIn: 900,
		});
		expect(typeof r.register.localLogin.data.userId).toBe("string");
		expect(r.register.localLogin.badPasswordStatus).toBe(401);
	}, 180000);
});
