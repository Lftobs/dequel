import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/team-management-runner.ts"], {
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

describe("team management routes", () => {
	it("scopes the team list so members see only their own teams", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.bootstrap).toBe("owner");
		expect(r.listScoping).toEqual({
			adminSeesAll: true,
			adminCallerRole: null,
			memberASlugs: ["mgmt-team-a"],
			memberARole: "member",
			memberACount: 3,
			memberBSlugs: ["mgmt-team-b"],
			lonerSeesNone: true,
		});
		expect(r.detail).toEqual({
			memberAStatus: 200,
			memberACallerRole: "member",
			memberBStatus: 404,
			lonerStatus: 404,
			rootStatus: 200,
			rootCallerRole: null,
			missingStatus: 404,
		});
	}, 180000);

	it("guards team create, patch, and delete by instance admin or team owner", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.create).toEqual({
			memberStatus: 403,
			status: 201,
			slug: "mgmt-team-c",
			memberCount: 0,
			callerRole: null,
			dupSlugStatus: 400,
			missingNameStatus: 400,
		});
		expect(r.teamPatch).toEqual({
			adminStatus: 403,
			memberStatus: 403,
			ownerStatus: 200,
			ownerName: "Mgmt Team A2",
			rootStatus: 200,
			dupSlugStatus: 400,
			missingStatus: 404,
		});
		expect(r.teamDelete).toEqual({
			memberStatus: 403,
			adminStatus: 403,
			emptyStatus: 200,
			missingStatus: 404,
		});
	}, 180000);

	it("lists members for team members and enforces the last team owner", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.membersList).toEqual({
			status: 200,
			usernames: ["mgmtadmina", "mgmtmembera", "mgmtownera"],
			memberARole: "member",
			memberADisplayName: null,
			outsiderStatus: 404,
			lonerStatus: 404,
			rootStatus: 200,
		});
		expect(r.memberRoles).toMatchObject({
			adminPatchStatus: 403,
			ownerPromotes: 200,
			promotedRole: "admin",
			invalidRoleStatus: 400,
			missingMemberStatus: 404,
			lastOwnerDemoteStatus: 400,
			lastOwnerDemoteMessage: "The last team owner cannot be removed or demoted",
			lastOwnerRemoveStatus: 400,
			lastOwnerRemoveByAdminStatus: 400,
			missingRemoveStatus: 404,
			removeWithSecondOwner: 200,
		});
	}, 180000);

	it("runs the invitation lifecycle: token once, register, used, revoked", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.invitations).toMatchObject({
			adminBlockedStatus: 403,
			createStatus: 201,
			tokenPrefix: "dqi_",
			expiresInDays: 7,
			pendingCount: 1,
			pendingEmail: "newdev@example.com",
			pendingInvitedByUsername: "mgmtownera",
			tokenNotListed: true,
			lonerListStatus: 404,
			badRoleStatus: 400,
			missingEmailStatus: 400,
		});
		expect(r.register).toMatchObject({
			status: 200,
			joinedTeam: true,
			pendingAfterRegister: 0,
			historyCount: 1,
			historyAccepted: true,
			reuseStatus: 410,
		});
		expect(typeof r.register.userId).toBe("string");
		expect(r.revoke).toEqual({
			adminStatus: 403,
			ownerStatus: 200,
			lookupAfterRevoke: { status: "not_found" },
			missingStatus: 404,
		});
	}, 180000);

	it("guards user admin routes and protects the last instance owner", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.usersList).toEqual({
			memberStatus: 403,
			status: 200,
			count: 9,
			authProvider: "local",
			instanceRole: "member",
			disabledAt: null,
			rootTeamCount: 0,
			memberATeamCount: 1,
		});
		expect(r.usersPatch).toMatchObject({
			promoteStatus: 200,
			promotedRole: "admin",
			demoteLastOwnerStatus: 400,
			demoteLastOwnerMessage: "The last instance owner cannot be demoted or disabled",
			disableLastOwnerStatus: 400,
			disableLastOwnerMessage: "The last instance owner cannot be demoted or disabled",
			selfDisableStatus: 400,
			selfDisableMessage: "You cannot disable your own account",
			disableLonerStatus: 200,
			reEnableStatus: 200,
			lonerReEnabledAt: null,
			missingStatus: 404,
			invalidRoleStatus: 400,
			secondOwnerPromoteStatus: 200,
			demoteWithSecondOwnerStatus: 200,
		});
		expect(r.usersPatch.lonerDisabledAt).toBeTruthy();
	}, 180000);
});
