import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/access-enforcement-runner.ts"], {
		cwd: `${import.meta.dir}/../../..`,
		timeout: 180000,
		env: {
			...process.env,
			TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://dequel:dequel@localhost:5433/dequel",
			WORKSPACE_ROOT: process.env.WORKSPACE_ROOT ?? "/tmp/opencode/dequel-access-workspace",
		},
	});

const parse = (stdout: string) => {
	const lines = stdout.trim().split("\n");
	return JSON.parse(lines[lines.length - 1]);
};

describe("access enforcement", () => {
	it("filters the project list to owned, team, and granted projects", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.listFiltering).toEqual({
			adminSeesPrivate: true,
			devSeesGranted: true,
			devBlindToTeam: true,
			devBlindToPrivate: true,
			teamSeesTeamProject: true,
			teamBlindToGranted: true,
			outsiderSeesNoneOfOurs: true,
		});
	}, 180000);

	it("hides inaccessible projects behind 404 while granting read to viewers", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.projectRead).toEqual({
			viewerStatus: 200,
			outsiderStatus: 404,
			outsiderMessage: "Project not found",
			adminPrivateStatus: 200,
		});
	}, 180000);

	it("lets developers deploy and refuses viewers and outsiders per capability", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.deploy).toEqual({
			developerStatus: 200,
			viewerStatus: 403,
			outsiderStatus: 404,
			outsiderMessage: "Project not found",
			envDeveloperStatus: 200,
			envDeveloperDefaultEnvStatus: 404,
			memberProjectlessStatus: 403,
		});
	}, 180000);

	it("enforces deployment routes via the owning project", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.deploymentGuards).toEqual({
			viewerDetailStatus: 200,
			outsiderDetailStatus: 404,
			teamBlindDetailStatus: 404,
			viewerRedeployStatus: 403,
			viewerCancelStatus: 403,
			viewerDeleteStatus: 403,
			developerRedeployStatus: 200,
		});
		const list = r.deploymentList;
		expect(list.devSeesGranted).toBe(true);
		expect(list.devBlindToTeam).toBe(true);
		expect(list.devBlindToPrivate).toBe(true);
		expect(list.teamSeesTeam).toBe(true);
		expect(list.teamBlindToGranted).toBe(true);
		expect(list.outsiderTotal).toBe(0);
		expect(list.outsiderBlindToGranted).toBe(true);
	}, 180000);

	it("enforces by-tag deploys per project and reports per-project failures", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.byTag.status).toBe(200);
		expect(r.byTag.devDeployments).toBe(1);
		expect(r.byTag.devFailures).toEqual([{ projectId: expect.any(String), error: "Project not found" }]);
		expect([...r.byTag.viewerFailures].sort()).toEqual(["Developer access is required", "Project not found"]);
	}, 180000);

	it("regenerates webhook tokens only for mutators", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.webhookToken).toEqual({ developerStatus: 200, viewerStatus: 403 });
	}, 180000);

	it("scopes env vars, domains, and compose to the resolved capability", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.envVars).toEqual({
			developerCreateStatus: 200,
			viewerCreateStatus: 403,
			outsiderCreateStatus: 404,
			viewerListStatus: 200,
			developerPatchStatus: 200,
			viewerPatchStatus: 403,
			viewerDeleteStatus: 403,
			developerRevealStatus: 200,
			developerDeleteStatus: 200,
		});
		expect(r.domains).toEqual({
			developerCreateStatus: 200,
			viewerCreateStatus: 403,
			outsiderCreateStatus: 404,
			viewerListStatus: 200,
			viewerDetailStatus: 200,
			viewerPatchStatus: 403,
			viewerDeleteStatus: 403,
		});
		expect(r.compose).toEqual({ viewerReadStatus: 200, viewerPutStatus: 403, developerPutStatus: 200 });
	}, 180000);

	it("resolves environment access through direct grants and project fall-through", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.environments).toEqual({
			teamMemberPatchStatus: 200,
			viewerPatchStatus: 403,
			envDeveloperPatchStatus: 200,
			outsiderPatchStatus: 404,
			developerDeleteStatus: 403,
			developerDeleteMessage: "Admin access is required",
			adminDeleteStatus: 200,
			teamMemberCreateStatus: 201,
			viewerCreateStatus: 403,
		});
	}, 180000);

	it("keeps project delete admin-only and assigns creation ownership", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.projectMutation).toEqual({
			developerPatchStatus: 200,
			viewerPatchStatus: 403,
			developerDeleteStatus: 403,
			developerDeleteMessage: "Admin access is required",
			adminDeleteStatus: 200,
		});
		expect(r.projectOwnership.status).toBe(200);
		expect(r.projectOwnership.matchesCreator).toBe(true);
		expect(r.projectOwnership.visibleToCreator).toBe(true);
	}, 180000);

	it("confines instance members to the member surface", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.memberSurface).toEqual({
			memberServersStatus: 403,
			memberServersMessage: "Instance member role required",
			memberProjectsStatus: 200,
			memberTeamsGetStatus: 200,
			memberTeamsPostStatus: 403,
			memberScalingStatus: 403,
			adminServersStatus: 200,
			anonymousStatus: 401,
		});
		expect(r.dispatch.allTracked).toBe(true);
		expect(r.dispatch.enqueued).toBeGreaterThanOrEqual(4);
	}, 180000);
});
