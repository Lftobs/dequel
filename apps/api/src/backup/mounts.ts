import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { getLatestRunningDeployment, getProjectById, getServerById } from "../db/repo";
import type { BackupRecord } from "../db/repo/backups";
import { createBackupRecord, getBackupRecord, updateBackupRecord } from "../db/repo/backups";
import { getBackupStorageSettings } from "../db/repo/settings";
import type { Mount, Server } from "../types";
import { mountDockerVolumeName } from "../db/repo/mounts";
import { dockerBin } from "../utils/docker-bin";
import { dockerRun, dockerRunStream, dockerRunWithStdin } from "../utils/docker-run";
import { createBackupDecryptStream, createBackupEncryptStream } from "./crypto";
import type { StorageConfig } from "./types";
import { S3_BACKUP_PREFIX } from "./types";
import { createStorage } from "./storage/index";

const ALPINE_IMAGE = "alpine:3.20";

export class MountBackupError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MountBackupError";
	}
}

const loadStorageConfig = async (): Promise<StorageConfig> => {
	const settings = await getBackupStorageSettings();
	if (settings.type === "s3") {
		return {
			type: "s3",
			endpoint: settings.s3Endpoint,
			accessKeyId: settings.s3AccessKeyId,
			secretAccessKey: settings.s3SecretAccessKey,
			bucket: settings.s3Bucket,
			region: settings.s3Region,
			prefix: S3_BACKUP_PREFIX,
		};
	}
	return { type: "local", path: settings.path };
};

const resolveMountServer = async (mount: Mount): Promise<Server | null> => {
	const project = await getProjectById(mount.projectId);
	const serverId = project?.serverId ?? "local";
	return (await getServerById(serverId).catch(() => null)) ?? (await getServerById("local").catch(() => null));
};

const assertVolumeMount = (mount: Mount) => {
	if (mount.type !== "volume") throw new MountBackupError("Only volume mounts can be backed up");
};

export const runMountBackup = async (mount: Mount): Promise<BackupRecord> => {
	assertVolumeMount(mount);
	const server = await resolveMountServer(mount);
	const storageConfig = await loadStorageConfig();
	const storage = createStorage(storageConfig);

	const record = await createBackupRecord({
		id: randomUUID(),
		targetId: mount.id,
		targetType: "mount",
		engine: "volume",
		filename: null,
		storageType: storageConfig.type,
		storagePath: null,
		sizeBytes: null,
		isEncrypted: true,
		status: "pending",
		error: null,
	});

	try {
		await updateBackupRecord(record.id, { status: "dumping" });
		const volumeName = mountDockerVolumeName(mount.projectId, mount.id);
		const tar = dockerRunStream(
			["run", "--rm", "-v", `${volumeName}:/data:ro`, ALPINE_IMAGE, "tar", "czf", "-", "-C", "/data", "."],
			server,
		);

		const { input: encInput, output: encOutput } = createBackupEncryptStream();
		tar.on("error", (err) => {
			encInput.destroy(err);
		});

		tar.pipe(encInput);

		await updateBackupRecord(record.id, { status: "uploading" });
		const filename = `${mount.id}-${new Date().toISOString().replace(/[:.]/g, "-")}.tar.gz.enc`;
		const { path: storagePath, size: sizeBytes } = await storage.upload(filename, encOutput);

		return await updateBackupRecord(record.id, {
			status: "completed",
			filename,
			storagePath,
			sizeBytes,
			isEncrypted: true,
			completedAt: new Date(),
		});
	} catch (error) {
		await updateBackupRecord(record.id, { status: "failed", error: String(error) }).catch(() => {});
		throw error;
	}
};

export const restoreMountBackup = async (mount: Mount, backupId: string): Promise<void> => {
	assertVolumeMount(mount);
	const job = await getBackupRecord(backupId);
	if (!job || job.targetId !== mount.id || job.targetType !== "mount") {
		throw new MountBackupError("Backup not found for this mount");
	}
	if (job.status !== "completed" || !job.storagePath) {
		throw new MountBackupError("Backup has not completed successfully");
	}

	const server = await resolveMountServer(mount);
	const deployment = await getLatestRunningDeployment(mount.projectId, mount.environmentId);
	const containerName = deployment?.containerName ?? null;
	if (containerName) {
		await dockerRun(dockerBin, ["stop", "-t", "10", containerName], server);
	}

	let restoreError: unknown = null;
	try {
		const storageConfig = await loadStorageConfig();
		const storage = createStorage(storageConfig);
		const downloadKey = storageConfig.type === "s3" ? job.storagePath : (job.filename ?? job.storagePath);
		const downloaded = await storage.download(downloadKey);

		let stream: Readable = downloaded;
		if (job.isEncrypted) {
			const { input: decInput, output: decOutput } = createBackupDecryptStream();
			downloaded.on("error", (err) => {
				decInput.destroy(err);
			});
			downloaded.pipe(decInput);
			stream = decOutput;
		}
		const gunzip = createGunzip();
		stream.on("error", (err) => {
			gunzip.destroy(err);
		});
		const payload = stream.pipe(gunzip);

		const volumeName = mountDockerVolumeName(mount.projectId, mount.id);
		const result = await dockerRunWithStdin(
			[
				"run",
				"--rm",
				"-i",
				"-v",
				`${volumeName}:/data`,
				ALPINE_IMAGE,
				"sh",
				"-c",
				"rm -rf /data/.[!.]* /data/* 2>/dev/null; tar xzf - -C /data",
			],
			payload,
			server,
		);
		if (result.code !== 0) {
			throw new MountBackupError(`Restore failed (${result.stderr || `exit ${result.code}`})`);
		}
	} catch (error) {
		restoreError = error;
	}

	if (containerName) {
		await dockerRun(dockerBin, ["start", containerName], server).catch((error) => {
			if (!restoreError) restoreError = error;
		});
	}
	if (restoreError) throw restoreError;
};
