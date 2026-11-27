import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/access-management-runner.ts"], {
		cwd: `${import.meta.dir}/../../..`,
		timeout: 180000,
		env: {
			...process.env,
			TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://dequel:dequel@localhost:5433/dequel",
			WORKSPACE_ROOT: process.env.WORKSPACE_ROOT ?? "/tmp/opencode/dequel-access-mgmt-workspace",
		},
	});

const parse = (stdout: string) => {
	const lines = stdout.trim().split("\n");
	return JSON.parse(lines[lines.length - 1]);
};

const ASSIGN_MESSAGE = "Team owner or instance admin access is required to assign a project to a team";

describe("resource access management routes", () => {
	it("assigns projects to teams on create and change with owner validation", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.projectCreate).toEqual({
			adminStatus: 200,
			adminTeamId: expect.any(String),
			adminOwnerMatchesRoot: true,
			memberStatus: 403,
			memberMessage: ASSIGN_MESSAGE,
			teamAdminStatus: 200,
			teamAdminTeamId: expect.any(String),
			unknownTeamStatus: 400,
		});
		expect(r.projectTeamPatch).toEqual({
			devStatus: 403,
			devMessage: "Admin access is required",
			teamAdminWrongTeamStatus: 403,
			teamAdminWrongTeamMessage: ASSIGN_MESSAGE,
			ownerWrongTeamStatus: 403,
			rootStatus: 200,
			rootTeamId: expect.any(String),
			unknownTeamStatus: 400,
			clearStatus: 200,
			clearedTeamId: null,
			restoreStatus: 200,
			restoredTeamId: expect.any(String),
		});
	}, 180000);

	it("serves the project access view with team summary and named grants", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.accessRead.teamSummaryStatus).toBe(200);
		expect(r.accessRead.teamSummary).toMatchObject({
			name: "Access Mgmt A",
			slug: "access-mgmt-a",
			memberCount: 3,
		});
		expect(r.accessRead).toMatchObject({
			viewerStatus: 403,
			developerStatus: 403,
			outsiderStatus: 404,
			missingProjectStatus: 404,
			privateTeam: null,
			privateGrantCount: 2,
			privateGrantUsername: "amgmtview",
			privateGrantDisplayName: "Viewer User",
			privateGrantRole: "viewer",
		});
	}, 180000);

	it("replaces the whole grant list atomically and refuses unknown users", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.accessReplace).toEqual({
			status: 200,
			message: "Access updated",
			projectId: expect.any(String),
			grantCount: 2,
			grantUsernames: ["amgmtdev", "amgmtgrantee"],
			granteeDisplayName: "Grantee A",
			viewerGrantGone: true,
			unknownUserStatus: 400,
			unknownUserMessage: "User not found: missing-user",
			grantsUnchangedAfterFailure: true,
			invalidRoleStatus: 400,
			nonArrayStatus: 400,
			duplicateStatus: 400,
			viewerStatus: 403,
			teamOwnerStatus: 200,
		});
	}, 180000);

	it("manages environment access separately from the owning project", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.envAccess).toEqual({
			rootStatus: 200,
			environmentName: "Mgmt Staging",
			environmentId: expect.any(String),
			grantCount: 1,
			developerStatus: 403,
			wrongProjectStatus: 404,
			replaceStatus: 200,
			replacedRole: "admin",
			envAdminStatus: 200,
			projectGrantsUntouched: true,
			unknownUserStatus: 400,
		});
	}, 180000);

	it("refuses deleting a team that still owns projects", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.teamDeleteWithProjects).toEqual({
			ownedStatus: 400,
			ownedMessage:
				"Team still owns 1 project; reassign them to another team or clear their team before deleting this team",
			clearStatus: 200,
			clearedStatus: 200,
			emptyTeamBStatus: 200,
		});
	}, 180000);
});
