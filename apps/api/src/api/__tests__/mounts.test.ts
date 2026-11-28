import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/mounts-runner.ts"], {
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

describe("mounts api", () => {
	it("enforces list, create, patch, and delete guards per capability", async () => {
		const r = parse((await run()).stdout);
		expect(r.guards).toEqual({
			devCreateStatus: 201,
			viewerCreateStatus: 403,
			outsiderCreateStatus: 404,
			outsiderCreateMessage: "Project not found",
			devListStatus: 200,
			listCarriesEnvironment: true,
			listCarriesVolumeName: true,
			viewerListStatus: 200,
			outsiderListStatus: 404,
			devPatchStatus: 200,
			viewerPatchStatus: 403,
			viewerDeleteStatus: 403,
		});
	}, 180000);

	it("rejects invalid paths, missing type fields, foreign environments, and duplicate names", async () => {
		const r = parse((await run()).stdout);
		expect(r.validation).toEqual({
			relativeStatus: 400,
			relativeMessage: "targetPath must be an absolute path",
			traversalStatus: 400,
			traversalMessage: "targetPath must not contain .. segments",
			bindlessStatus: 400,
			bindlessMessage: "hostPath is required for bind mounts",
			filelessStatus: 400,
			filelessMessage: "content is required for file mounts",
			crossEnvStatus: 400,
			crossEnvMessage: "Environment does not belong to this project",
			duplicateStatus: 400,
			duplicateMessage: "A mount with this name already exists in the project",
		});
	}, 180000);

	it("gates bind host paths behind the instance allowlist", async () => {
		const r = parse((await run()).stdout);
		expect(r.allowlist).toEqual({
			putStatus: 200,
			getStatus: 200,
			getEchoes: [],
			viewerPutStatus: 403,
			denyStatus: 400,
			denyMessage: "Bind mount host path /etc/secrets is not within an allowed prefix (/srv/data)",
			allowOkStatus: 201,
		});
	}, 180000);

	it("resolves volume, bind, and file mounts through the server transport at deploy time", async () => {
		const r = parse((await run()).stdout);
		expect(r.deployChecks).toEqual({
			missingErrorNamesNode: true,
			statWentThroughTransport: true,
			resolvedBind: true,
			resolvedVolume: true,
			fileMountStatus: 201,
			stagedFileMount: true,
			stagedThroughTransport: true,
		});
	}, 180000);

	it("scopes mounts to their environment at deploy time", async () => {
		const r = parse((await run()).stdout);
		expect(r.environmentScope).toEqual({
			createStatus: 201,
			prodExcludesScoped: true,
			stagingIncludesScoped: true,
			prodIncludesGlobal: true,
		});
	}, 180000);

	it("refuses bind and file mounts on agent nodes and rides volume mounts in the payload", async () => {
		const r = parse((await run()).stdout);
		expect(r.agentRefusal).toEqual({
			bindCreateStatus: 201,
			bindError: 'Server "AgentNode" uses agent mode, which does not support bind mounts',
			bindDeploymentFailed: true,
			bindFailureNamesNode: true,
			volumeMountStatus: 201,
			volumeQueued: true,
			volumeRidesPayload: true,
			fileCreateStatus: 201,
			fileError: 'Server "AgentNode" uses agent mode, which does not support file mounts',
		});
	}, 180000);

	it("backs up and restores volume mounts through the transport with container stop and start", async () => {
		const r = parse((await run()).stdout);
		expect(r.backupRestore).toEqual({
			backupStatus: 201,
			backupTargetType: "mount",
			backupEngine: "volume",
			backupCompleted: true,
			backupEncrypted: true,
			backupStored: true,
			tarThroughTransport: true,
			listStatus: 200,
			listCount: 1,
			viewerBackupStatus: 403,
			bindBackupStatus: 400,
			restoreStatus: 200,
			restoreStoppedContainer: true,
			restoreUntarOrder: true,
			restoreWrongBackupStatus: 404,
			viewerRestoreStatus: 403,
			restoreRefusesMissingMount: true,
			mountDeleted: true,
			downloadStatus: 200,
			downloadContentType: "application/octet-stream",
			downloadDisposition: expect.stringContaining(".tar.gz.enc"),
			transportCallsDuringBackup: true,
		});
	}, 180000);

	it("prunes the named volume through the transport after the confirm", async () => {
		const r = parse((await run()).stdout);
		expect(r.prune).toEqual({
			pruneStatus: 200,
			prunedNamedVolume: true,
			viewerPruneStatus: 403,
			bindPruneStatus: 400,
		});
	}, 180000);
});
