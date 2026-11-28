import { mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createRunnerDatabase } from "../../db/__tests__/runner-db";
import { setDbProvider } from "../../db/db-provider";
import * as schema from "../../db/schema";

const { pool, drop } = await createRunnerDatabase();
const db = drizzle(pool, { schema });
setDbProvider(async () => db);

const fileUrl = (relPath: string) => new URL(relPath, import.meta.url).toString();

const NEVER_DUE_CRON = "59 23 31 2 *";

const dockerExecCalls: any[][] = [];
let releaseHang: (() => void) | null = null;
let dockerExecBehavior: (...args: any[]) => Promise<{ code: number; stdout: string; stderr: string }> = () =>
	Promise.resolve({ code: 0, stdout: "task ok", stderr: "" });

mock.module(fileUrl("../../utils/docker-run"), () => ({
	getDockerTargetArgs: mock(() => []),
	dockerRun: mock(() => Promise.resolve("")),
	dockerRunTry: mock(() => Promise.resolve("")),
	dockerExecStream: mock(() => null),
	dockerExec: mock((...args: any[]) => {
		dockerExecCalls.push(args);
		return dockerExecBehavior(...args);
	}),
	dockerExecWithStdin: mock(() => Promise.resolve({ code: 0, stdout: "", stderr: "" })),
	ensureContainerRemoved: mock(() => Promise.resolve()),
	ensureVolumeRemoved: mock(() => Promise.resolve()),
}));

const waitForRun = async (taskId: string, runId: string, timeoutMs = 8000) => {
	const { listRuns } = await import("../../db/repo");
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const run = (await listRuns(taskId)).find((r) => r.id === runId);
		if (run && run.status !== "running") return run;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	return null;
};

try {
	const { tasksRoutes } = await import("../../api/tasks/index");
	const { taskScheduler } = await import("../../scheduling/tasks");
	const {
		createDeployment,
		createEnvironment,
		createLocalUser,
		createProject,
		createServer,
		findOrCreatePamUser,
		getOrCreateProductionEnvironment,
		grantAccess,
		listRuns,
		recordTaskRunStart,
		updateDeploymentStatus,
		updateServerStatus,
	} = await import("../../db/repo");
	const { ensureLocalServer } = await import("../../db/repo/servers");

	await ensureLocalServer();

	const results: any = {};

	const root = await findOrCreatePamUser("TasksRoot");
	const devUser = await createLocalUser({ username: "taskdev", password: "password123", displayName: "Task Dev" });
	const viewUser = await createLocalUser({ username: "taskview", password: "password123" });
	const outUser = await createLocalUser({ username: "taskout", password: "password123" });

	const proj = await createProject({
		name: "TasksProject",
		sourceType: "git",
		repoUrl: "https://github.com/test/tasks-project.git",
		ownerUserId: root.id,
	});
	const projOther = await createProject({ name: "TasksOther", ownerUserId: root.id });
	const projSsh = await createProject({
		name: "TasksSsh",
		sourceType: "git",
		repoUrl: "https://github.com/test/tasks-ssh.git",
		ownerUserId: root.id,
	});
	await grantAccess({ resourceType: "project", resourceId: proj.id, userId: devUser.id, role: "developer" });
	await grantAccess({ resourceType: "project", resourceId: proj.id, userId: viewUser.id, role: "viewer" });

	const production = await getOrCreateProductionEnvironment(proj.id);
	const staging = await createEnvironment(proj.id, { name: "Staging", slug: "staging" });
	const review = await createEnvironment(proj.id, { name: "Review", slug: "review" });
	const otherProduction = await getOrCreateProductionEnvironment(projOther.id);
	const sshProduction = await getOrCreateProductionEnvironment(projSsh.id);

	const depProd = await createDeployment({
		projectId: proj.id,
		serverId: "local",
		sourceType: "git",
		sourceRef: "https://github.com/test/tasks-project.git",
		environmentId: production.id,
	});
	await updateDeploymentStatus(depProd.id, "running", { containerName: "tasks-prod-ctr" });
	const depStaging = await createDeployment({
		projectId: proj.id,
		serverId: "local",
		sourceType: "git",
		sourceRef: "https://github.com/test/tasks-project.git",
		environmentId: staging.id,
	});
	await updateDeploymentStatus(depStaging.id, "running", { containerName: "tasks-staging-ctr" });

	const sshServer = await createServer({
		name: "SshNode",
		host: "203.0.113.10",
		port: 22,
		mode: "ssh",
		sshUser: "root",
	});
	await updateServerStatus(sshServer.id, "connected");
	const depSsh = await createDeployment({
		projectId: projSsh.id,
		serverId: sshServer.id,
		sourceType: "git",
		sourceRef: "https://github.com/test/tasks-ssh.git",
		environmentId: sshProduction.id,
	});
	await updateDeploymentStatus(depSsh.id, "running", { containerName: "tasks-ssh-ctr" });

	const asUser = (user: unknown, path: string, init?: RequestInit) => {
		const req = new Request(`http://localhost${path}`, init);
		if (user) (req as any).dequelUser = user;
		return req;
	};
	const handle = (user: unknown, path: string, init?: RequestInit) => tasksRoutes.handle(asUser(user, path, init));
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
	const createTaskBody = (extra: Record<string, unknown> = {}) => ({
		name: "Task",
		command: "echo hello",
		cron: NEVER_DUE_CRON,
		...extra,
	});
	const postTask = (user: unknown, projectId: string, body: unknown) =>
		handle(user, `/projects/${projectId}/tasks`, postBody(body));
	const triggerRun = async (user: unknown, taskId: string) => {
		const res = await handle(user, `/tasks/${taskId}/run`, { method: "POST" });
		return { res, body: await json(res) };
	};

	const devCreate = await postTask(devUser, proj.id, {
		name: "Prod cleanup",
		command: "echo prod",
		cron: NEVER_DUE_CRON,
		environmentId: production.id,
	});
	const mainTask = (await json(devCreate)).data;
	const viewerCreate = await postTask(viewUser, proj.id, createTaskBody());
	const outsiderCreate = await postTask(outUser, proj.id, createTaskBody());

	const devListRes = await handle(devUser, `/projects/${proj.id}/tasks`);
	const devList = (await json(devListRes)).data;
	const viewerListRes = await handle(viewUser, `/projects/${proj.id}/tasks`);
	const outsiderListRes = await handle(outUser, `/projects/${proj.id}/tasks`);

	const devPatch = await handle(devUser, `/tasks/${mainTask.id}`, patchBody({ name: "Prod cleanup v2" }));
	const viewerPatch = await handle(viewUser, `/tasks/${mainTask.id}`, patchBody({ name: "Nope" }));
	const outsiderPatch = await handle(outUser, `/tasks/${mainTask.id}`, patchBody({ name: "Nope" }));

	const scratchRes = await postTask(devUser, proj.id, {
		name: "Scratch",
		command: "echo scratch",
		cron: NEVER_DUE_CRON,
	});
	const scratchTask = (await json(scratchRes)).data;
	await recordTaskRunStart(scratchTask.id, "manual");
	const viewerDelete = await handle(viewUser, `/tasks/${mainTask.id}`, { method: "DELETE" });
	const devDelete = await handle(devUser, `/tasks/${scratchTask.id}`, { method: "DELETE" });
	const { rows: cascadeRows } = await pool.query("SELECT count(*)::int AS c FROM task_runs WHERE task_id = $1", [
		scratchTask.id,
	]);

	const viewerRun = await handle(viewUser, `/tasks/${mainTask.id}/run`, { method: "POST" });
	const viewerRuns = await handle(viewUser, `/tasks/${mainTask.id}/runs`);
	const outsiderRuns = await handle(outUser, `/tasks/${mainTask.id}/runs`);

	results.guards = {
		devCreateStatus: devCreate.status,
		viewerCreateStatus: viewerCreate.status,
		outsiderCreateStatus: outsiderCreate.status,
		outsiderCreateMessage: (await json(outsiderCreate)).message,
		devListStatus: devListRes.status,
		viewerListStatus: viewerListRes.status,
		outsiderListStatus: outsiderListRes.status,
		listCarriesEnvironment: devList.some((t: any) => t.id === mainTask.id && t.environmentName === "Production"),
		devPatchStatus: devPatch.status,
		viewerPatchStatus: viewerPatch.status,
		outsiderPatchStatus: outsiderPatch.status,
		viewerDeleteStatus: viewerDelete.status,
		devDeleteStatus: devDelete.status,
		deleteCascadesRuns: cascadeRows[0].c === 0,
		viewerRunStatus: viewerRun.status,
		viewerRunsStatus: viewerRuns.status,
		outsiderRunsStatus: outsiderRuns.status,
	};

	const invalidCron = await postTask(devUser, proj.id, createTaskBody({ cron: "not-a-cron" }));
	const sixFields = await postTask(devUser, proj.id, createTaskBody({ cron: "0 0 * * * *" }));
	const missingName = await postTask(devUser, proj.id, { command: "echo x", cron: NEVER_DUE_CRON });
	const missingCommand = await postTask(devUser, proj.id, { name: "No command", cron: NEVER_DUE_CRON });
	const crossEnv = await postTask(devUser, proj.id, createTaskBody({ environmentId: otherProduction.id }));
	const patchInvalidCron = await handle(devUser, `/tasks/${mainTask.id}`, patchBody({ cron: "61 * * * *" }));
	results.validation = {
		invalidCronStatus: invalidCron.status,
		invalidCronMessage: (await json(invalidCron)).message,
		sixFieldsStatus: sixFields.status,
		missingNameStatus: missingName.status,
		missingCommandStatus: missingCommand.status,
		crossEnvStatus: crossEnv.status,
		crossEnvMessage: (await json(crossEnv)).message,
		patchInvalidCronStatus: patchInvalidCron.status,
	};

	const manual = await triggerRun(devUser, mainTask.id);
	const manualRun = manual.body.data?.run;
	const manualFinished = manualRun ? await waitForRun(mainTask.id, manualRun.id) : null;
	const execCallForManual = dockerExecCalls[dockerExecCalls.length - 1];
	const runsListRes = await handle(devUser, `/tasks/${mainTask.id}/runs`);
	const runsList = (await json(runsListRes)).data;
	results.manualRun = {
		triggerStatus: manual.res.status,
		skipped: manual.body.data?.skipped,
		recorded: Boolean(manualFinished),
		status: manualFinished?.status,
		exitCode: manualFinished?.exitCode,
		trigger: manualFinished?.trigger,
		output: manualFinished?.output,
		containerName: manualFinished?.containerName,
		execContainer: execCallForManual?.[0],
		execCommand: execCallForManual?.[1],
		execServerId: execCallForManual?.[2]?.id,
		execServerMode: execCallForManual?.[2]?.mode,
		runsNewestFirst: runsList?.[0]?.id === manualRun?.id,
		runsStatus: runsListRes.status,
	};

	dockerExecBehavior = () =>
		new Promise((resolve) => {
			releaseHang = () => resolve({ code: 0, stdout: "long done", stderr: "" });
		});
	const longRes = await postTask(devUser, proj.id, {
		name: "Long runner",
		command: "sleep 60",
		cron: NEVER_DUE_CRON,
		environmentId: staging.id,
	});
	const longTask = (await json(longRes)).data;
	const longFirst = await triggerRun(devUser, longTask.id);
	const longSecond = await triggerRun(devUser, longTask.id);
	const skippedRun = longSecond.body.data?.run;
	const longRunsAfterSkip = await listRuns(longTask.id);
	releaseHang?.();
	const longFirstRun = longFirst.body.data?.run;
	const longFirstFinished = longFirstRun ? await waitForRun(longTask.id, longFirstRun.id) : null;
	results.overlap = {
		firstSkipped: longFirst.body.data?.skipped,
		secondStatus: longSecond.res.status,
		secondSkipped: longSecond.body.data?.skipped,
		skippedStatus: skippedRun?.status,
		skippedTrigger: skippedRun?.trigger,
		skippedOutputMentionsProgress: Boolean(skippedRun?.output?.includes("already in progress")),
		firstStillRunningAtSkip: longRunsAfterSkip.some((r: any) => r.id === longFirstRun?.id && r.status === "running"),
		firstFinished: longFirstFinished?.status,
	};

	dockerExecBehavior = () => Promise.resolve({ code: 0, stdout: "task ok", stderr: "" });
	const stagingRes = await postTask(devUser, proj.id, {
		name: "Staging task",
		command: "echo staging",
		cron: NEVER_DUE_CRON,
		environmentId: staging.id,
	});
	const stagingTask = (await json(stagingRes)).data;
	const envlessRes = await postTask(devUser, proj.id, {
		name: "Envless",
		command: "echo envless",
		cron: NEVER_DUE_CRON,
	});
	const envlessTask = (await json(envlessRes)).data;

	const runAndAwait = async (taskId: string, user: unknown = devUser) => {
		const { res, body } = await triggerRun(user, taskId);
		const run = body.data?.run;
		const finished = run ? await waitForRun(taskId, run.id) : null;
		return { res, body, run, finished, execCall: dockerExecCalls[dockerExecCalls.length - 1] };
	};

	const stagingOutcome = await runAndAwait(stagingTask.id);
	const envlessOutcome = await runAndAwait(envlessTask.id);
	results.environmentScope = {
		stagingStatus: stagingOutcome.res.status,
		stagingContainer: stagingOutcome.finished?.containerName,
		stagingExecContainer: stagingOutcome.execCall?.[0],
		envlessStatus: envlessOutcome.res.status,
		envlessContainer: envlessOutcome.finished?.containerName,
		envlessExecContainer: envlessOutcome.execCall?.[0],
		envlessPickedLatest: envlessOutcome.execCall?.[0] === "tasks-staging-ctr",
	};

	const sshTaskRes = await postTask(root, projSsh.id, { name: "Ssh task", command: "echo ssh", cron: NEVER_DUE_CRON });
	const sshTask = (await json(sshTaskRes)).data;
	const sshOutcome = await runAndAwait(sshTask.id, root);
	const execCallsBeforeOffline = dockerExecCalls.length;
	await updateServerStatus(sshServer.id, "disconnected");
	const offlineOutcome = await runAndAwait(sshTask.id, root);
	results.sshTransport = {
		createStatus: sshTaskRes.status,
		sshTriggerStatus: sshOutcome.res.status,
		sshServerMode: sshOutcome.execCall?.[2]?.mode,
		sshServerId: sshOutcome.execCall?.[2]?.id === sshServer.id,
		sshContainer: sshOutcome.finished?.containerName,
		sshStatus: sshOutcome.finished?.status,
		offlineTriggerStatus: offlineOutcome.res.status,
		offlineStatus: offlineOutcome.finished?.status,
		offlineNamesNode: Boolean(offlineOutcome.finished?.output?.includes("SshNode")),
		offlineSaysOffline: Boolean(offlineOutcome.finished?.output?.includes("offline")),
		offlineSkippedExec: dockerExecCalls.length === execCallsBeforeOffline,
	};

	const reviewRes = await postTask(devUser, proj.id, {
		name: "Review task",
		command: "echo review",
		cron: NEVER_DUE_CRON,
		environmentId: review.id,
	});
	const reviewTask = (await json(reviewRes)).data;
	const reviewOutcome = await runAndAwait(reviewTask.id);
	results.failures = {
		reviewStatus: reviewOutcome.res.status,
		reviewRunStatus: reviewOutcome.finished?.status,
		reviewNamesNoDeployment: Boolean(reviewOutcome.finished?.output?.includes("No running deployment")),
	};

	const retentionRes = await postTask(devUser, proj.id, {
		name: "Retention task",
		command: "echo retain",
		cron: NEVER_DUE_CRON,
		environmentId: production.id,
		retentionRuns: 2,
	});
	const retentionTask = (await json(retentionRes)).data;
	const retentionRuns: string[] = [];
	for (let i = 0; i < 4; i++) {
		const outcome = await runAndAwait(retentionTask.id);
		if (i === 0) retentionRuns.push(outcome.run?.id);
	}
	const remainingRuns = await listRuns(retentionTask.id);
	results.retention = {
		createStatus: retentionRes.status,
		remainingCount: remainingRuns.length,
		firstRunPruned: retentionRuns.length === 1 && !remainingRuns.some((r: any) => r.id === retentionRuns[0]),
		allFinished: remainingRuns.every((r: any) => r.status !== "running"),
	};

	const schedRes = await postTask(devUser, proj.id, {
		name: "Every minute",
		command: "echo sched",
		cron: "* * * * *",
		environmentId: production.id,
	});
	const schedTask = (await json(schedRes)).data;
	const minuteStart = Math.floor(Date.now() / 60_000) * 60_000;
	await (taskScheduler as any).tick();
	const schedRuns = await listRuns(schedTask.id);
	const schedFirstRun = schedRuns[0];
	const schedFinished = schedFirstRun ? await waitForRun(schedTask.id, schedFirstRun.id) : null;
	const sameMinute = Math.floor(Date.now() / 60_000) * 60_000 === minuteStart;
	await (taskScheduler as any).tick();
	const schedRunsAfterSecond = await listRuns(schedTask.id);
	results.schedulerTick = {
		createStatus: schedRes.status,
		fired: Boolean(schedFirstRun),
		trigger: schedFirstRun?.trigger,
		status: schedFinished?.status,
		containerName: schedFinished?.containerName,
		watermarkHeld: sameMinute ? schedRunsAfterSecond.length === schedRuns.length : true,
	};

	console.log(JSON.stringify(results));
} catch (err: any) {
	console.error(err?.stack ?? String(err));
	await drop();
	process.exit(1);
} finally {
	await drop();
}
