import type { Readable } from "node:stream";
import { dockerExec, dockerExecStream, dockerExecWithStdin } from "../../utils/docker-run";
import type { BackupAdapter, BackupContext } from "../adapter";

const clientArgs = (ctx: BackupContext, extra: string[] = []): string[] => [
	"-u",
	ctx.target.credentials.username,
	`-p${ctx.target.credentials.password}`,
	...extra,
	ctx.target.databaseName,
];

export const mariadbAdapter: BackupAdapter = {
	engine: "mariadb",

	async dump(ctx: BackupContext): Promise<Readable> {
		return dockerExecStream(
			ctx.target.containerName,
			["mariadb-dump", ...clientArgs(ctx), "--single-transaction", "--routines", "--triggers"],
			ctx.server,
		);
	},

	async restore(ctx: BackupContext, data: Readable): Promise<void> {
		const result = await dockerExecWithStdin(
			ctx.target.containerName,
			["mariadb", ...clientArgs(ctx)],
			data,
			ctx.server,
		);
		if (result.code !== 0) throw new Error(result.stderr || result.stdout || "MariaDB restore failed");
	},

	async importDump(ctx: BackupContext, data: Readable): Promise<void> {
		const result = await dockerExecWithStdin(
			ctx.target.containerName,
			["mariadb", ...clientArgs(ctx)],
			data,
			ctx.server,
		);
		if (result.code !== 0) throw new Error(result.stderr || result.stdout || "MariaDB import failed");
	},

	async ping(ctx: BackupContext): Promise<boolean> {
		try {
			const result = await dockerExec(
				ctx.target.containerName,
				["mariadb", ...clientArgs(ctx, ["-e", "SELECT 1"])],
				ctx.server,
			);
			return result.code === 0;
		} catch {
			return false;
		}
	},
};
