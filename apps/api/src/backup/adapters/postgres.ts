import type { Readable } from "node:stream";
import { dockerExec, dockerExecStream, dockerExecWithStdin } from "../../utils/docker-run";
import { peekHeader } from "../../utils/stream-peek";
import type { BackupAdapter, BackupContext } from "../adapter";

export const recreatePostgresDatabase = async (ctx: BackupContext): Promise<void> => {
	await dockerExec(
		ctx.target.containerName,
		["dropdb", "-U", ctx.target.credentials.username, "--if-exists", ctx.target.databaseName],
		ctx.server,
	);
	await dockerExec(
		ctx.target.containerName,
		["createdb", "-U", ctx.target.credentials.username, "-O", ctx.target.credentials.username, ctx.target.databaseName],
		ctx.server,
	);
};

const pgRestoreArgs = (ctx: BackupContext): string[] => [
	"pg_restore",
	"-U",
	ctx.target.credentials.username,
	"-d",
	ctx.target.databaseName,
	"--no-owner",
	"--no-acl",
	"--clean",
];

const psqlArgs = (ctx: BackupContext): string[] => [
	"psql",
	"-U",
	ctx.target.credentials.username,
	"-d",
	ctx.target.databaseName,
];

const restoreDump = async (ctx: BackupContext, data: Readable): Promise<void> => {
	const { header, stream } = await peekHeader(data, 5);
	const isCustom = header.toString("utf8", 0, 5) === "PGDMP";
	await recreatePostgresDatabase(ctx);
	const result = await dockerExecWithStdin(
		ctx.target.containerName,
		isCustom ? pgRestoreArgs(ctx) : psqlArgs(ctx),
		stream,
		ctx.server,
	);
	if (result.code !== 0) throw new Error(result.stderr || result.stdout || "PostgreSQL restore failed");
};

export const postgresAdapter: BackupAdapter = {
	engine: "postgresql",

	async dump(ctx: BackupContext): Promise<Readable> {
		return dockerExecStream(
			ctx.target.containerName,
			["pg_dump", "-U", ctx.target.credentials.username, "-d", ctx.target.databaseName, "--no-owner", "--no-acl"],
			ctx.server,
		);
	},

	async restore(ctx: BackupContext, data: Readable): Promise<void> {
		await restoreDump(ctx, data);
	},

	async importDump(ctx: BackupContext, data: Readable): Promise<void> {
		await restoreDump(ctx, data);
	},

	async ping(ctx: BackupContext): Promise<boolean> {
		try {
			const result = await dockerExec(
				ctx.target.containerName,
				["pg_isready", "-U", ctx.target.credentials.username],
				ctx.server,
			);
			return result.code === 0;
		} catch {
			return false;
		}
	},
};
