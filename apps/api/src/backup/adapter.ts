import type { Readable } from "node:stream";
import type { Server } from "../../types";
import type { BackupTarget, DatabaseType } from "./types";

export interface BackupContext {
	target: BackupTarget;
	server: Server | null;
}

export interface ImportDumpOptions {
	gzip: boolean;
}

export type ImportDump = (ctx: BackupContext, data: Readable, opts: ImportDumpOptions) => Promise<void>;

export interface BackupAdapter {
	readonly engine: DatabaseType;

	dump(ctx: BackupContext): Promise<Readable>;

	restore(ctx: BackupContext, data: Readable): Promise<void>;

	importDump?: ImportDump;

	prepare?(ctx: BackupContext): Promise<void>;

	ping(ctx: BackupContext): Promise<boolean>;
}

export const requireImportDump = (adapter: BackupAdapter): ImportDump => {
	if (!adapter.importDump) throw new Error(`Engine ${adapter.engine} does not support dump import`);
	return adapter.importDump;
};
