import { Readable } from "node:stream";
import { listMountsForDeploy, mountDockerVolumeName } from "../db/repo";
import type { Mount, Server } from "../types";
import { dockerBin } from "../utils/docker-bin";
import { dockerRun, dockerRunWithStdin, ensureVolumeRemoved } from "../utils/docker-run";

const MOUNT_STAGING_ROOT = "/var/lib/dequel/mounts";
const ALPINE_IMAGE = "alpine:3.20";

export interface MountVolumeEntry {
	hostPath?: string;
	volumeName?: string;
	mountPath: string;
	readOnly?: boolean;
}

export interface AgentMountVolume {
	volumeName: string;
	mountPath: string;
}

const nodeName = (server: Server | null) => server?.name ?? "local";

const agentRefusal = (server: Server | null, feature: string) =>
	new Error(`Server "${nodeName(server)}" uses agent mode, which does not support ${feature}`);

const assertNotAgent = (mounts: Mount[], server: Server | null) => {
	for (const mount of mounts) {
		if (mount.type === "bind") throw agentRefusal(server, "bind mounts");
		if (mount.type === "file") throw agentRefusal(server, "file mounts");
	}
};

const assertHostPathExists = async (hostPath: string, server: Server | null) => {
	try {
		await dockerRun(
			dockerBin,
			["run", "--rm", "-v", "/:/host:ro", ALPINE_IMAGE, "sh", "-c", 'test -e "$1"', "sh", `/host${hostPath}`],
			server,
		);
	} catch {
		throw new Error(`Bind mount host path ${hostPath} does not exist on server "${nodeName(server)}"`);
	}
};

const stageFileContent = async (mount: Mount, server: Server | null): Promise<MountVolumeEntry> => {
	const fileName = `${mount.projectId.replace(/[^a-zA-Z0-9-]/g, "")}-${mount.id.replace(/[^a-zA-Z0-9-]/g, "")}`;
	const result = await dockerRunWithStdin(
		[
			"run",
			"--rm",
			"-i",
			"-v",
			`${MOUNT_STAGING_ROOT}:/out`,
			ALPINE_IMAGE,
			"sh",
			"-c",
			'cat > "$1"',
			"sh",
			`/out/${fileName}`,
		],
		Readable.from([Buffer.from(mount.content ?? "", "utf8")]),
		server,
	);
	if (result.code !== 0) {
		throw new Error(
			`Failed to stage file mount ${mount.name} on server "${nodeName(server)}" (${result.stderr || `exit ${result.code}`})`,
		);
	}
	return { hostPath: `${MOUNT_STAGING_ROOT}/${fileName}`, mountPath: mount.targetPath, readOnly: true };
};

export const resolveMountVolumes = async (opts: {
	projectId: string;
	environmentId?: string | null;
	server?: Server | null;
	onLog?: (line: string) => Promise<void> | void;
}): Promise<MountVolumeEntry[]> => {
	const mounts = await listMountsForDeploy(opts.projectId, opts.environmentId ?? undefined);
	if (mounts.length === 0) return [];
	if (opts.server?.mode === "agent") {
		assertNotAgent(mounts, opts.server);
		return mounts.map((mount) => ({
			volumeName: mountDockerVolumeName(mount.projectId, mount.id),
			mountPath: mount.targetPath,
		}));
	}

	const entries: MountVolumeEntry[] = [];
	for (const mount of mounts) {
		if (mount.type === "volume") {
			entries.push({
				volumeName: mountDockerVolumeName(mount.projectId, mount.id),
				mountPath: mount.targetPath,
			});
		} else if (mount.type === "bind") {
			const hostPath = mount.hostPath ?? "";
			if (!hostPath) throw new Error(`Bind mount ${mount.name} has no host path configured`);
			await assertHostPathExists(hostPath, opts.server ?? null);
			entries.push({ hostPath, mountPath: mount.targetPath });
		} else {
			entries.push(await stageFileContent(mount, opts.server ?? null));
		}
	}
	if (opts.onLog) await opts.onLog(`Mounting ${entries.length} explicit mount(s)`);
	return entries;
};

export const agentMountVolumes = async (
	projectId: string,
	environmentId: string | null | undefined,
	server: Server | null,
): Promise<AgentMountVolume[]> => {
	const mounts = await listMountsForDeploy(projectId, environmentId ?? undefined);
	if (mounts.length === 0) return [];
	assertNotAgent(mounts, server);
	return mounts.map((mount) => ({
		volumeName: mountDockerVolumeName(mount.projectId, mount.id),
		mountPath: mount.targetPath,
	}));
};

export const pruneMountVolume = async (mount: Mount, server: Server | null): Promise<void> => {
	if (mount.type !== "volume") throw new Error("Only volume mounts can be pruned");
	await ensureVolumeRemoved(mountDockerVolumeName(mount.projectId, mount.id), server);
};
