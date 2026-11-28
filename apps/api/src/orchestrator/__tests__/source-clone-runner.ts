import { mock } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const fileUrl = (relPath: string) => new URL(relPath, import.meta.url).toString();

type SpawnCall = { cmd: string; args: string[]; cwd?: string };

const spawnCalls: SpawnCall[] = [];
let spawnImpl: ((cmd: string, args: string[]) => { code: number; stdout: string; stderr: string }) | null = null;

mock.module(fileUrl("../../utils/process-exec"), () => ({
	safeSpawn: mock(async (cmd: string, args: string[], options?: any) => {
		spawnCalls.push({ cmd, args, cwd: options?.cwd });
		if (spawnImpl) return spawnImpl(cmd, args);
		return { code: 0, stdout: "", stderr: "" };
	}),
}));

const workspaceRoot = mkdtempSync(join(tmpdir(), "dequel-source-clone-"));

mock.module(fileUrl("../../utils/config"), () => ({
	config: { workspaceRoot },
}));

const { prepareSourceWorkspace } = await import("../source");

const REPO_URL = "https://github.com/acme/web";
const SHA = "abcdef1234567890abcdef1234567890abcdef12";

const gitCalls = () => spawnCalls.filter((call) => call.cmd === "git");
const resetCalls = () => {
	spawnCalls.length = 0;
};
const cloneArgs = () => gitCalls().find((call) => call.args[0] === "clone")?.args ?? null;
const fetchArgs = () => gitCalls().find((call) => call.args[0] === "fetch")?.args ?? null;
const scrub = (args: string[] | null) =>
	args === null ? null : args.map((arg) => (arg.startsWith(workspaceRoot) ? "<ROOT>" : arg));

const results: any = {};

try {
	await prepareSourceWorkspace("dep-shallow", REPO_URL, "main");
	results.shallowClone = scrub(cloneArgs());
	results.shallowCallCount = gitCalls().length;

	resetCalls();
	await prepareSourceWorkspace("dep-full", REPO_URL, "main", undefined, null, null, { cloneMode: "full" });
	results.fullClone = scrub(cloneArgs());
	results.fullCloneHasDepth = cloneArgs()?.includes("--depth") ?? null;

	resetCalls();
	await prepareSourceWorkspace("dep-full-sha", REPO_URL, undefined, SHA, null, null, { cloneMode: "full" });
	results.fullFetch = fetchArgs();

	resetCalls();
	await prepareSourceWorkspace("dep-shallow-sha", REPO_URL, undefined, SHA);
	results.shallowFetch = fetchArgs();
	results.shallowFetchSequence = gitCalls().map((call) => call.args[0]);

	resetCalls();
	await prepareSourceWorkspace("dep-sub-cl", REPO_URL, "main", undefined, null, null, { submodules: true });
	results.submoduleClone = scrub(cloneArgs());

	resetCalls();
	await prepareSourceWorkspace("dep-sub-sha", REPO_URL, undefined, SHA, null, null, { submodules: true });
	results.submoduleFetchSequence = gitCalls().map((call) => call.args[0]);
	results.submoduleUpdateShallow = gitCalls()[4]?.args ?? null;

	resetCalls();
	await prepareSourceWorkspace("dep-sub-full", REPO_URL, undefined, SHA, null, null, {
		cloneMode: "full",
		submodules: true,
	});
	results.submoduleUpdateFull = gitCalls()[4]?.args ?? null;

	resetCalls();
	await prepareSourceWorkspace("dep-lfs", REPO_URL, "main", undefined, null, null, { lfs: true });
	results.lfsSequence = gitCalls().map((call) => call.args[0]);
	results.lfsInstall = gitCalls()[0]?.args ?? null;
	results.lfsInstallCwd = gitCalls()[0]?.cwd?.startsWith(workspaceRoot) ?? null;
	results.lfsPull = gitCalls()[2]?.args ?? null;
	results.lfsPullCwd = gitCalls()[2]?.cwd?.startsWith(workspaceRoot) ?? null;

	resetCalls();
	await prepareSourceWorkspace("dep-lfs-sha", REPO_URL, undefined, SHA, null, null, { lfs: true });
	results.lfsShaSequence = gitCalls().map((call) => call.args[0]);
	results.lfsShaPull = gitCalls()[5]?.args ?? null;

	resetCalls();
	await prepareSourceWorkspace("dep-nolfs", REPO_URL, "main", undefined, null, null, {
		cloneMode: "full",
		submodules: true,
	});
	results.noLfsAllModes = gitCalls().some((call) => call.args[0] === "lfs");

	resetCalls();
	await prepareSourceWorkspace("dep-all", REPO_URL, "main", undefined, null, null, {
		cloneMode: "full",
		submodules: true,
		lfs: true,
	});
	results.allModesSequence = gitCalls().map((call) => call.args[0]);
	results.allModesClone = scrub(cloneArgs());
	results.allModesCloneHasDepth = cloneArgs()?.includes("--depth") ?? null;

	resetCalls();
	spawnImpl = (cmd, args) =>
		args[0] === "lfs"
			? { code: 1, stdout: "", stderr: "git: 'lfs' is not a git command. See 'git --help'." }
			: { code: 0, stdout: "", stderr: "" };
	try {
		await prepareSourceWorkspace("dep-lfs-missing", REPO_URL, "main", undefined, null, null, { lfs: true });
		results.missingLfsError = null;
	} catch (error) {
		results.missingLfsError = error instanceof Error ? error.message : String(error);
	}
	results.missingLfsSequence = gitCalls().map((call) => call.args[0]);

	console.log(JSON.stringify(results));
} catch (error) {
	console.error(error);
	process.exitCode = 1;
} finally {
	rmSync(workspaceRoot, { recursive: true, force: true });
}
