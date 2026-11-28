import { mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { createRunnerDatabase } from "../../db/__tests__/runner-db";
import { setDbProvider } from "../../db/db-provider";
import * as schema from "../../db/schema";

const { pool, drop } = await createRunnerDatabase();
const db = drizzle(pool, { schema });
setDbProvider(async () => db);

const fileUrl = (relPath: string) => new URL(relPath, import.meta.url).toString();

const opLog: { kind: string; args: any[] }[] = [];
const dockerRunStreamCalls: any[][] = [];
let dockerRunBehavior: (...args: any[]) => Promise<string> = () => Promise.resolve("");

mock.module(fileUrl("../../utils/docker-run"), () => ({
	getDockerTargetArgs: mock(() => []),
	dockerRun: mock((...args: any[]) => {
		opLog.push({ kind: "run", args });
		return dockerRunBehavior(...args);
	}),
	dockerRunTry: mock(() => Promise.resolve("")),
	dockerRunStream: mock((...args: any[]) => {
		opLog.push({ kind: "stream", args });
		dockerRunStreamCalls.push(args);
		return Readable.from([gzipSync(Buffer.from("mount-backup-tarball"))]);
	}),
	dockerRunWithStdin: mock(async (...args: any[]) => {
		opLog.push({ kind: "stdin", args });
		return { code: 0, stdout: "", stderr: "" };
	}),
	dockerExec: mock(() => Promise.resolve({ code: 0, stdout: "", stderr: "" })),
	dockerExecStream: mock(() => null),
	dockerExecWithStdin: mock(() => Promise.resolve({ code: 0, stdout: "", stderr: "" })),
	ensureContainerRemoved: mock(() => Promise.resolve()),
	ensureVolumeRemoved: mock(async (...args: any[]) => {
		opLog.push({ kind: "volumeRm", args });
		return Promise.resolve();
	}),
}));

const asUser = (user: unknown, path: string, init?: RequestInit) => {
	const req = new Request(`http://localhost${path}`, init);
	if (user) (req as any).dequelUser = user;
	return req;
};

const json = (res: Response) => res.json() as Promise<any>;
const body = (data: unknown): RequestInit => ({
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify(data),
});
const putBody = (data: unknown): RequestInit => ({
	method: "PUT",
	headers: { "content-type": "application/json" },
	body: JSON.stringify(data),
});
const patchBody = (data: unknown): RequestInit => ({
	method: "PATCH",
	headers: { "content-type": "application/json" },
	body: JSON.stringify(data),
});

try {
	const { mountsRoutes } = await import("../../api/mounts/index");
	const { settingsRoutes } = await import("../../api/settings/index");
	const { resolveMountVolumes } = await import("../../orchestrator/mounts");
	const { queueRemoteDeployment } = await import("../../agents/deployments");
	const {
		createDeployment,
		createEnvironment,
		createLocalUser,
		createProject,
		createServer,
		findOrCreatePamUser,
		getDeploymentById,
		getMountById,
		getOrCreateProductionEnvironment,
		grantAccess,
		updateDeploymentStatus,
		updateServerStatus,
		upsertBackupStorageSettings,
	} = await import("../../db/repo");
	const { ensureLocalServer } = await import("../../db/repo/servers");

	await ensureLocalServer();
	await upsertBackupStorageSettings({
		type: "local",
		path: "/tmp/opencode/dequel-mounts-backups",
		s3Endpoint: "",
		s3AccessKeyId: "",
		s3SecretAccessKey: "",
		s3Bucket: "",
		s3Region: "auto",
		systemBackupSchedule: "0 */6 * * *",
		systemBackupRetention: 7,
	});

	const results: any = {};

	const root = await findOrCreatePamUser("MountsRoot");
	const devUser = await createLocalUser({ username: "mountdev", password: "password123", displayName: "Mount Dev" });
	const viewUser = await createLocalUser({ username: "mountview", password: "password123" });
	const outUser = await createLocalUser({ username: "mountout", password: "password123" });

	const proj = await createProject({
		name: "MountsProject",
		sourceType: "git",
		repoUrl: "https://github.com/test/mounts-project.git",
		ownerUserId: root.id,
	});
	const projOther = await createProject({ name: "MountsOther", ownerUserId: root.id });
	await grantAccess({ resourceType: "project", resourceId: proj.id, userId: devUser.id, role: "developer" });
	await grantAccess({ resourceType: "project", resourceId: proj.id, userId: viewUser.id, role: "viewer" });

	const production = await getOrCreateProductionEnvironment(proj.id);
	const staging = await createEnvironment(proj.id, { name: "Staging", slug: "staging" });
	const otherProduction = await getOrCreateProductionEnvironment(projOther.id);

	const handle = (user: unknown, path: string, init?: RequestInit) => mountsRoutes.handle(asUser(user, path, init));
	const handleSettings = (user: unknown, path: string, init?: RequestInit) =>
		settingsRoutes.handle(asUser(user, path, init));
	const mountBody = (extra: Record<string, unknown> = {}) => ({
		name: "Assets",
		type: "volume",
		targetPath: "/app/assets",
		...extra,
	});
	const postMount = (user: unknown, projectId: string, data: unknown) =>
		handle(user, `/projects/${projectId}/mounts`, body(data));

	const devVolumeRes = await postMount(devUser, proj.id, mountBody());
	const devVolume = (await json(devVolumeRes)).data;
	const viewerCreateRes = await postMount(viewUser, proj.id, mountBody({ name: "Blocked", targetPath: "/app/x" }));
	const outsiderCreateRes = await postMount(outUser, proj.id, mountBody({ name: "Nope", targetPath: "/app/x" }));

	const devListRes = await handle(devUser, `/projects/${proj.id}/mounts`);
	const devList = (await json(devListRes)).data;
	const viewerListRes = await handle(viewUser, `/projects/${proj.id}/mounts`);
	const outsiderListRes = await handle(outUser, `/projects/${proj.id}/mounts`);

	const devPatchRes = await handle(devUser, `/mounts/${devVolume.id}`, patchBody({ name: "Assets v2" }));
	const viewerPatchRes = await handle(viewUser, `/mounts/${devVolume.id}`, patchBody({ name: "Nope" }));
	const viewerDeleteRes = await handle(viewUser, `/mounts/${devVolume.id}`, { method: "DELETE" });

	results.guards = {
		devCreateStatus: devVolumeRes.status,
		viewerCreateStatus: viewerCreateRes.status,
		outsiderCreateStatus: outsiderCreateRes.status,
		outsiderCreateMessage: (await json(outsiderCreateRes)).message,
		devListStatus: devListRes.status,
		listCarriesEnvironment: devList.some((m: any) => m.id === devVolume.id && m.environmentName === null),
		listCarriesVolumeName: Boolean(devVolume.volumeName?.startsWith(`dq-`)),
		viewerListStatus: viewerListRes.status,
		outsiderListStatus: outsiderListRes.status,
		devPatchStatus: devPatchRes.status,
		viewerPatchStatus: viewerPatchRes.status,
		viewerDeleteStatus: viewerDeleteRes.status,
	};

	const relative = await postMount(devUser, proj.id, mountBody({ name: "Rel", targetPath: "app/data" }));
	const traversal = await postMount(devUser, proj.id, mountBody({ name: "Trav", targetPath: "/app/../etc" }));
	const bindless = await postMount(devUser, proj.id, mountBody({ name: "Bindless", type: "bind" }));
	const fileless = await postMount(devUser, proj.id, mountBody({ name: "Fileless", type: "file" }));
	const crossEnv = await postMount(devUser, proj.id, mountBody({ name: "Cross", environmentId: otherProduction.id }));
	const duplicate = await postMount(devUser, proj.id, mountBody({ name: "Assets v2", targetPath: "/app/other" }));
	results.validation = {
		relativeStatus: relative.status,
		relativeMessage: (await json(relative)).message,
		traversalStatus: traversal.status,
		traversalMessage: (await json(traversal)).message,
		bindlessStatus: bindless.status,
		bindlessMessage: (await json(bindless)).message,
		filelessStatus: fileless.status,
		filelessMessage: (await json(fileless)).message,
		crossEnvStatus: crossEnv.status,
		crossEnvMessage: (await json(crossEnv)).message,
		duplicateStatus: duplicate.status,
		duplicateMessage: (await json(duplicate)).message,
	};

	const allowRes = await handleSettings(root, "/settings/bind-mounts", putBody({ allowlist: ["/srv/data"] }));
	const allowDenyRes = await postMount(
		devUser,
		proj.id,
		mountBody({ name: "Secrets", type: "bind", hostPath: "/etc/secrets" }),
	);
	const allowOkRes = await postMount(
		devUser,
		proj.id,
		mountBody({ name: "Uploads", type: "bind", hostPath: "/srv/data/uploads", targetPath: "/app/uploads" }),
	);
	const viewerAllowRes = await handleSettings(viewUser, "/settings/bind-mounts", putBody({ allowlist: ["/srv/data"] }));
	await handleSettings(root, "/settings/bind-mounts", putBody({ allowlist: [] }));
	const allowGetRes = await handleSettings(root, "/settings/bind-mounts");
	results.allowlist = {
		putStatus: allowRes.status,
		getStatus: allowGetRes.status,
		getEchoes: (await json(allowGetRes)).data?.allowlist,
		viewerPutStatus: viewerAllowRes.status,
		denyStatus: allowDenyRes.status,
		denyMessage: (await json(allowDenyRes)).message,
		allowOkStatus: allowOkRes.status,
	};

	const bindMount = (await json(allowOkRes)).data;
	const sshServer = await createServer({
		name: "NodeOne",
		host: "203.0.113.20",
		port: 22,
		mode: "ssh",
		sshUser: "root",
	});
	await updateServerStatus(sshServer.id, "connected");
	const sshNode = { ...sshServer, mode: "ssh" } as any;

	const statIndexBefore = opLog.length;
	dockerRunBehavior = (cmd: string, args: string[]) => {
		if (args.some((a) => String(a).includes('test -e "$1"'))) {
			return Promise.reject(new Error("docker stat failed"));
		}
		return Promise.resolve("");
	};
	let missingError: string | null = null;
	try {
		await resolveMountVolumes({ projectId: proj.id, environmentId: production.id, server: sshNode });
	} catch (error) {
		missingError = error instanceof Error ? error.message : String(error);
	}
	const statCall = opLog.slice(statIndexBefore).find((op) => op.kind === "run");

	dockerRunBehavior = () => Promise.resolve("");
	const resolved = await resolveMountVolumes({
		projectId: proj.id,
		environmentId: production.id,
		server: sshNode,
	});

	const fileMountRes = await postMount(
		devUser,
		proj.id,
		mountBody({ name: "Config", type: "file", content: "key: value\n", targetPath: "/etc/app/config.yaml" }),
	);
	const fileMount = (await json(fileMountRes)).data;
	const resolvedWithFile = await resolveMountVolumes({
		projectId: proj.id,
		environmentId: production.id,
		server: sshNode,
	});
	const stageCall = opLog.filter((op) => op.kind === "stdin").at(-1);

	results.deployChecks = {
		missingErrorNamesNode: Boolean(missingError?.includes("NodeOne") && missingError?.includes("/srv/data/uploads")),
		statWentThroughTransport: Boolean(
			statCall &&
				statCall.args[1]?.some((a: any) => String(a).includes('test -e "$1"')) &&
				statCall.args[2]?.id === sshServer.id,
		),
		resolvedBind: resolved.some(
			(entry: any) => entry.hostPath === "/srv/data/uploads" && entry.mountPath === "/app/uploads" && !entry.readOnly,
		),
		resolvedVolume: resolved.some(
			(entry: any) => entry.volumeName === devVolume.volumeName && entry.mountPath === "/app/assets",
		),
		fileMountStatus: fileMountRes.status,
		stagedFileMount: resolvedWithFile.some(
			(entry: any) =>
				entry.readOnly === true &&
				String(entry.hostPath).startsWith("/var/lib/dequel/mounts/") &&
				entry.mountPath === "/etc/app/config.yaml",
		),
		stagedThroughTransport: Boolean(
			stageCall &&
				stageCall.args[0]?.some((a: any) => String(a).includes("cat >")) &&
				stageCall.args[2]?.id === sshServer.id,
		),
	};

	const scopedRes = await postMount(
		devUser,
		proj.id,
		mountBody({ name: "Staging only", targetPath: "/app/staging", environmentId: staging.id }),
	);
	const scopedMount = (await json(scopedRes)).data;
	const resolveProd = await resolveMountVolumes({ projectId: proj.id, environmentId: production.id, server: null });
	const resolveStaging = await resolveMountVolumes({ projectId: proj.id, environmentId: staging.id, server: null });
	results.environmentScope = {
		createStatus: scopedRes.status,
		prodExcludesScoped: !resolveProd.some((entry: any) => entry.mountPath === "/app/staging"),
		stagingIncludesScoped: resolveStaging.some((entry: any) => entry.mountPath === "/app/staging"),
		prodIncludesGlobal: resolveProd.some((entry: any) => entry.mountPath === "/app/assets"),
	};

	const agentServer = await createServer({ name: "AgentNode", host: "203.0.113.30", port: 2375, mode: "agent" });
	const projAgent = await createProject({
		name: "MountsAgent",
		sourceType: "git",
		repoUrl: "https://github.com/test/mounts-agent.git",
		ownerUserId: root.id,
		serverId: agentServer.id,
	});
	const agentProduction = await getOrCreateProductionEnvironment(projAgent.id);

	const agentBindRes = await postMount(
		root,
		projAgent.id,
		mountBody({ name: "Agent bind", type: "bind", hostPath: "/srv/agent", targetPath: "/app/bind" }),
	);
	const agentBind = (await json(agentBindRes)).data;
	const agentDeployment = await createDeployment({
		projectId: projAgent.id,
		serverId: agentServer.id,
		sourceType: "git",
		sourceRef: "https://github.com/test/mounts-agent.git",
		environmentId: agentProduction.id,
	});
	let agentBindError: string | null = null;
	try {
		await queueRemoteDeployment(agentDeployment, projAgent);
	} catch (error) {
		agentBindError = error instanceof Error ? error.message : String(error);
	}
	const agentBindDeployment = await getDeploymentById(agentDeployment.id);

	const projAgentVolumes = await createProject({
		name: "MountsAgentVolumes",
		sourceType: "git",
		repoUrl: "https://github.com/test/mounts-agent-volumes.git",
		ownerUserId: root.id,
		serverId: agentServer.id,
	});
	const agentVolumeMountRes = await postMount(
		root,
		projAgentVolumes.id,
		mountBody({ name: "Agent volume", targetPath: "/app/data" }),
	);
	const agentVolumeMount = (await json(agentVolumeMountRes)).data;
	const agentVolumeDeployment = await createDeployment({
		projectId: projAgentVolumes.id,
		serverId: agentServer.id,
		sourceType: "git",
		sourceRef: "https://github.com/test/mounts-agent-volumes.git",
	});
	let agentVolumeError: string | null = null;
	try {
		await queueRemoteDeployment(agentVolumeDeployment, projAgentVolumes);
	} catch (error) {
		agentVolumeError = error instanceof Error ? error.message : String(error);
	}
	const agentVolumeDeploymentAfter = await getDeploymentById(agentVolumeDeployment.id);
	const { rows: agentJobRows } = await pool.query("SELECT payload FROM agent_jobs WHERE deployment_id = $1", [
		agentVolumeDeployment.id,
	]);
	const agentPayload = agentJobRows[0]?.payload ?? {};

	const agentFileRes = await postMount(
		root,
		projAgentVolumes.id,
		mountBody({ name: "Agent file", type: "file", content: "x: 1\n", targetPath: "/etc/app/x.yaml" }),
	);
	const agentFileDeployment = await createDeployment({
		projectId: projAgentVolumes.id,
		serverId: agentServer.id,
		sourceType: "git",
		sourceRef: "https://github.com/test/mounts-agent-volumes.git",
	});
	let agentFileError: string | null = null;
	try {
		await queueRemoteDeployment(agentFileDeployment, projAgentVolumes);
	} catch (error) {
		agentFileError = error instanceof Error ? error.message : String(error);
	}

	results.agentRefusal = {
		bindCreateStatus: agentBindRes.status,
		bindError: agentBindError,
		bindDeploymentFailed: agentBindDeployment?.status === "failed",
		bindFailureNamesNode: Boolean(agentBindDeployment?.failureReason?.includes("AgentNode")),
		volumeMountStatus: agentVolumeMountRes.status,
		volumeQueued: agentVolumeError === null && agentVolumeDeploymentAfter?.status === "pending",
		volumeRidesPayload: Boolean(
			agentPayload?.volumes?.some(
				(v: any) => v.volumeName === agentVolumeMount.volumeName && v.mountPath === "/app/data",
			),
		),
		fileCreateStatus: agentFileRes.status,
		fileError: agentFileError,
	};

	const opBeforeBackup = opLog.length;
	const backupRes = await handle(devUser, `/mounts/${devVolume.id}/backup`, { method: "POST" });
	const backupRecord = (await json(backupRes)).data;
	const backupsListRes = await handle(devUser, `/mounts/${devVolume.id}/backups`);
	const backupsList = (await json(backupsListRes)).data;
	const viewerBackupRes = await handle(viewUser, `/mounts/${devVolume.id}/backup`, { method: "POST" });
	const tarCall = dockerRunStreamCalls.at(-1);
	const bindBackupRes = await handle(devUser, `/mounts/${bindMount.id}/backup`, { method: "POST" });

	const appDeployment = await createDeployment({
		projectId: proj.id,
		serverId: "local",
		sourceType: "git",
		sourceRef: "https://github.com/test/mounts-project.git",
		environmentId: production.id,
	});
	await updateDeploymentStatus(appDeployment.id, "running", { containerName: "mounts-app-ctr" });

	const opBeforeRestore = opLog.length;
	const restoreRes = await handle(devUser, `/mounts/${devVolume.id}/restore/${backupRecord.id}`, { method: "POST" });
	const stopIndex = opLog
		.slice(opBeforeRestore)
		.findIndex((op) => op.kind === "run" && op.args[1]?.[0] === "stop" && op.args[1]?.includes("mounts-app-ctr"));
	const untarIndex = opLog
		.slice(opBeforeRestore)
		.findIndex((op) => op.kind === "stdin" && op.args[0]?.some((a: any) => String(a).includes("tar xzf")));
	const startIndex = opLog
		.slice(opBeforeRestore)
		.findIndex((op) => op.kind === "run" && op.args[1]?.[0] === "start" && op.args[1]?.includes("mounts-app-ctr"));
	const restoreWrongBackup = await handle(
		devUser,
		`/mounts/${devVolume.id}/restore/00000000-0000-0000-0000-000000000000`,
		{
			method: "POST",
		},
	);
	const viewerRestoreRes = await handle(viewUser, `/mounts/${devVolume.id}/restore/${backupRecord.id}`, {
		method: "POST",
	});

	const downloadRes = await handle(devUser, `/mounts/${devVolume.id}/backups/${backupRecord.id}/download`);
	await handle(devUser, `/mounts/${devVolume.id}`, { method: "DELETE" });
	const restoreDeletedMount = await handle(devUser, `/mounts/${devVolume.id}/restore/${backupRecord.id}`, {
		method: "POST",
	});
	const deletedMount = await getMountById(devVolume.id);

	results.backupRestore = {
		backupStatus: backupRes.status,
		backupTargetType: backupRecord?.targetType,
		backupEngine: backupRecord?.engine,
		backupCompleted: backupRecord?.status === "completed",
		backupEncrypted: backupRecord?.isEncrypted === true,
		backupStored: Boolean(backupRecord?.storagePath?.includes("dequel-mounts-backups")),
		tarThroughTransport: Boolean(
			tarCall &&
				tarCall[0]?.some((a: any) => String(a) === "tar") &&
				tarCall[0]?.some((a: any) => String(a).includes(`${devVolume.volumeName}:/data:ro`)) &&
				tarCall[1]?.id === "local",
		),
		listStatus: backupsListRes.status,
		listCount: backupsList.length,
		viewerBackupStatus: viewerBackupRes.status,
		bindBackupStatus: bindBackupRes.status,
		restoreStatus: restoreRes.status,
		restoreStoppedContainer: stopIndex >= 0,
		restoreUntarOrder: stopIndex >= 0 && untarIndex > stopIndex && startIndex > untarIndex,
		restoreWrongBackupStatus: restoreWrongBackup.status,
		viewerRestoreStatus: viewerRestoreRes.status,
		restoreRefusesMissingMount: restoreDeletedMount.status === 404,
		mountDeleted: deletedMount === null,
		downloadStatus: downloadRes.status,
		downloadContentType: downloadRes.headers.get("content-type"),
		downloadDisposition: downloadRes.headers.get("content-disposition"),
		transportCallsDuringBackup: opLog.slice(opBeforeBackup, opBeforeRestore).every((op) => op.kind === "stream"),
	};

	const pruneMountRes = await postMount(devUser, proj.id, mountBody({ name: "Prune me", targetPath: "/app/prune" }));
	const pruneMount = (await json(pruneMountRes)).data;
	const opBeforePrune = opLog.length;
	const pruneRes = await handle(devUser, `/mounts/${pruneMount.id}/prune`, { method: "POST" });
	const pruneCall = opLog.slice(opBeforePrune).find((op) => op.kind === "volumeRm");
	const viewerPruneRes = await handle(viewUser, `/mounts/${pruneMount.id}/prune`, { method: "POST" });
	const bindPruneRes = await handle(devUser, `/mounts/${bindMount.id}/prune`, { method: "POST" });
	results.prune = {
		pruneStatus: pruneRes.status,
		prunedNamedVolume: Boolean(
			pruneCall && pruneCall.args[0] === pruneMount.volumeName && pruneCall.args[1]?.id === "local",
		),
		viewerPruneStatus: viewerPruneRes.status,
		bindPruneStatus: bindPruneRes.status,
	};

	console.log(JSON.stringify(results));
} catch (err: any) {
	console.error(err?.stack ?? String(err));
	await drop();
	process.exit(1);
} finally {
	await drop();
}
