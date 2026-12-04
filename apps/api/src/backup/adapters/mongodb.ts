import type { Readable } from "node:stream";
import { dockerExec, dockerExecStream, dockerExecWithStdin } from "../../utils/docker-run";
import type { BackupAdapter, BackupContext, ImportDumpOptions } from "../adapter";

export const mongoAdapter: BackupAdapter = {
	engine: "mongodb",

	async dump(ctx: BackupContext): Promise<Readable> {
		return dockerExecStream(
			ctx.target.containerName,
			[
				"mongodump",
				"--uri",
				`mongodb://${ctx.target.credentials.username}:${ctx.target.credentials.password}@localhost:27017/${ctx.target.databaseName}?authSource=admin`,
				"--archive",
			],
			ctx.server,
		);
	},

	async restore(ctx: BackupContext, data: Readable): Promise<void> {
		const result = await dockerExecWithStdin(
			ctx.target.containerName,
			[
				"mongorestore",
				"--uri",
				`mongodb://${ctx.target.credentials.username}:${ctx.target.credentials.password}@localhost:27017/${ctx.target.databaseName}?authSource=admin`,
				"--archive",
				"--drop",
			],
			data,
			ctx.server,
		);
		if (result.code !== 0) throw new Error(result.stderr || result.stdout || "MongoDB restore failed");
	},

	async importDump(ctx: BackupContext, data: Readable, opts: ImportDumpOptions): Promise<void> {
		const result = await dockerExecWithStdin(
			ctx.target.containerName,
			[
				"mongorestore",
				"--uri",
				`mongodb://${ctx.target.credentials.username}:${ctx.target.credentials.password}@localhost:27017/${ctx.target.databaseName}?authSource=admin`,
				"--archive",
				...(opts.gzip ? ["--gzip"] : []),
				"--drop",
			],
			data,
			ctx.server,
		);
		if (result.code !== 0) throw new Error(result.stderr || result.stdout || "MongoDB import failed");
	},

	async ping(ctx: BackupContext): Promise<boolean> {
		try {
			const result = await dockerExec(
				ctx.target.containerName,
				["mongosh", "--eval", "db.adminCommand('ping')"],
				ctx.server,
			);
			return result.code === 0;
		} catch {
			return false;
		}
	},
};
