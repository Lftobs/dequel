import { Readable } from "node:stream";
import { dockerExec, dockerExecStream, dockerExecWithStdin, dockerRun } from "../../utils/docker-run";
import { peekHeader } from "../../utils/stream-peek";
import type { BackupAdapter, BackupContext, ImportDumpOptions } from "../adapter";
import type { DatabaseType } from "../types";

interface RedisFamilyConfig {
	engine: DatabaseType;
	clientBin: string;
}

const authArgs = (ctx: BackupContext, bin: string): string[] =>
	ctx.target.credentials.password ? [bin, "-a", ctx.target.credentials.password] : [bin];

const isPingable = async (ctx: BackupContext, bin: string): Promise<boolean> => {
	try {
		const result = await dockerExec(ctx.target.containerName, [...authArgs(ctx, bin), "ping"], ctx.server);
		return result.code === 0;
	} catch {
		return false;
	}
};

const swapRdbFile = async (ctx: BackupContext, clientBin: string, data: Readable): Promise<void> => {
	await dockerExec(
		ctx.target.containerName,
		[...authArgs(ctx, clientBin), "CONFIG", "SET", "save", ""],
		ctx.server,
	).catch(() => {});
	await dockerExecWithStdin(
		ctx.target.containerName,
		["sh", "-c", "cat > /data/dequel-restore.rdb && mv /data/dequel-restore.rdb /data/dump.rdb"],
		data,
		ctx.server,
	);
	await dockerRun("docker", ["kill", ctx.target.containerName], ctx.server);
	await dockerRun("docker", ["start", ctx.target.containerName], ctx.server);
};

const waitForPing = async (ctx: BackupContext, engine: string, clientBin: string): Promise<void> => {
	const deadline = Date.now() + 60_000;
	while (Date.now() < deadline) {
		if (await isPingable(ctx, clientBin)) return;
		await new Promise((resolve) => setTimeout(resolve, 2000));
	}
	throw new Error(`${engine} container did not come back up with the restored dataset`);
};

const collectBuffer = (stream: Readable): Promise<Buffer> =>
	new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		stream.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
		stream.on("end", () => resolve(Buffer.concat(chunks)));
		stream.on("error", reject);
	});

export const createRedisFamilyAdapter = ({ engine, clientBin }: RedisFamilyConfig): BackupAdapter => ({
	engine,

	async dump(ctx: BackupContext): Promise<Readable> {
		const saved = await dockerExec(ctx.target.containerName, [...authArgs(ctx, clientBin), "SAVE"], ctx.server);
		if (saved.code !== 0) throw new Error(saved.stderr || saved.stdout || `${engine} SAVE failed`);
		return dockerExecStream(ctx.target.containerName, ["cat", "/data/dump.rdb"], ctx.server);
	},

	async restore(ctx: BackupContext, data: Readable): Promise<void> {
		await swapRdbFile(ctx, clientBin, data);
		await waitForPing(ctx, engine, clientBin);
	},

	async importDump(ctx: BackupContext, data: Readable, opts: ImportDumpOptions): Promise<void> {
		if (opts.gzip) throw new Error(`${engine} does not accept gzip-compressed dumps`);
		const { header, stream } = await peekHeader(data, 5);
		if (header.toString("utf8", 0, 5) !== "REDIS") {
			const payload = await collectBuffer(stream);
			await dockerExecWithStdin(ctx.target.containerName, authArgs(ctx, clientBin), Readable.from(payload), ctx.server);
			return;
		}
		await swapRdbFile(ctx, clientBin, stream);
		await waitForPing(ctx, engine, clientBin);
	},

	async ping(ctx: BackupContext): Promise<boolean> {
		return isPingable(ctx, clientBin);
	},
});
