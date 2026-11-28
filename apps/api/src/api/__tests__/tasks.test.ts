import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/tasks-runner.ts"], {
		cwd: `${import.meta.dir}/../../..`,
		timeout: 180000,
		env: {
			...process.env,
			TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://dequel:dequel@localhost:5433/dequel",
			WORKSPACE_ROOT: process.env.WORKSPACE_ROOT ?? "/tmp/opencode/dequel-tasks-workspace",
		},
	});

const parse = (stdout: string) => {
	const lines = stdout.trim().split("\n");
	return JSON.parse(lines[lines.length - 1]);
};

describe("scheduled tasks api", () => {
	it("enforces create, list, patch, and delete guards per capability", async () => {
		const r = parse((await run()).stdout);
		expect(r.guards).toEqual({
			devCreateStatus: 201,
			viewerCreateStatus: 403,
			outsiderCreateStatus: 404,
			outsiderCreateMessage: "Project not found",
			devListStatus: 200,
			viewerListStatus: 200,
			outsiderListStatus: 404,
			listCarriesEnvironment: true,
			devPatchStatus: 200,
			viewerPatchStatus: 403,
			outsiderPatchStatus: 404,
			viewerDeleteStatus: 403,
			devDeleteStatus: 200,
			deleteCascadesRuns: true,
			viewerRunStatus: 403,
			viewerRunsStatus: 200,
			outsiderRunsStatus: 404,
		});
	}, 180000);

	it("rejects invalid cron, missing fields, and foreign environments with 400", async () => {
		const r = parse((await run()).stdout);
		expect(r.validation).toEqual({
			invalidCronStatus: 400,
			invalidCronMessage: "cron must be a valid 5-field cron expression",
			sixFieldsStatus: 400,
			missingNameStatus: 400,
			missingCommandStatus: 400,
			crossEnvStatus: 400,
			crossEnvMessage: "Environment does not belong to this project",
			patchInvalidCronStatus: 400,
		});
	}, 180000);

	it("records a manual run against the local server transport", async () => {
		const r = parse((await run()).stdout);
		expect(r.manualRun).toEqual({
			triggerStatus: 201,
			skipped: false,
			recorded: true,
			status: "succeeded",
			exitCode: 0,
			trigger: "manual",
			output: "task ok",
			containerName: "tasks-prod-ctr",
			execContainer: "tasks-prod-ctr",
			execCommand: ["sh", "-lc", "echo prod"],
			execServerId: "local",
			execServerMode: "local",
			runsNewestFirst: true,
			runsStatus: 200,
		});
	}, 180000);

	it("marks a second manual run skipped while one is running", async () => {
		const r = parse((await run()).stdout);
		expect(r.overlap).toEqual({
			firstSkipped: false,
			secondStatus: 200,
			secondSkipped: true,
			skippedStatus: "skipped",
			skippedTrigger: "manual",
			skippedOutputMentionsProgress: true,
			firstStillRunningAtSkip: true,
			firstFinished: "succeeded",
		});
	}, 180000);

	it("targets the scoped environment's deployment and picks the latest when unscoped", async () => {
		const r = parse((await run()).stdout);
		expect(r.environmentScope).toEqual({
			stagingStatus: 201,
			stagingContainer: "tasks-staging-ctr",
			stagingExecContainer: "tasks-staging-ctr",
			envlessStatus: 201,
			envlessContainer: "tasks-staging-ctr",
			envlessExecContainer: "tasks-staging-ctr",
			envlessPickedLatest: true,
		});
	}, 180000);

	it("executes through the ssh transport and fails runs on an offline node", async () => {
		const r = parse((await run()).stdout);
		expect(r.sshTransport).toEqual({
			createStatus: 201,
			sshTriggerStatus: 201,
			sshServerMode: "ssh",
			sshServerId: true,
			sshContainer: "tasks-ssh-ctr",
			sshStatus: "succeeded",
			offlineTriggerStatus: 201,
			offlineStatus: "failed",
			offlineNamesNode: true,
			offlineSaysOffline: true,
			offlineSkippedExec: true,
		});
	}, 180000);

	it("fails with a clear message when no deployment is running", async () => {
		const r = parse((await run()).stdout);
		expect(r.failures).toEqual({
			reviewStatus: 201,
			reviewRunStatus: "failed",
			reviewNamesNoDeployment: true,
		});
	}, 180000);

	it("prunes finished runs beyond the retention policy", async () => {
		const r = parse((await run()).stdout);
		expect(r.retention).toEqual({
			createStatus: 201,
			remainingCount: 2,
			firstRunPruned: true,
			allFinished: true,
		});
	}, 180000);

	it("runs due tasks from the scheduler tick once per minute", async () => {
		const r = parse((await run()).stdout);
		expect(r.schedulerTick).toEqual({
			createStatus: 201,
			fired: true,
			trigger: "schedule",
			status: "succeeded",
			containerName: "tasks-prod-ctr",
			watermarkHeld: true,
		});
	}, 180000);
});
