import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const REPO_URL = "https://github.com/acme/web";
const SHA = "abcdef1234567890abcdef1234567890abcdef12";

const run = () =>
	exec("bun", ["run", "src/orchestrator/__tests__/source-clone-runner.ts"], {
		cwd: `${import.meta.dir}/../../..`,
		timeout: 180000,
	});

const parse = (stdout: string) => {
	const lines = stdout.trim().split("\n");
	return JSON.parse(lines[lines.length - 1]);
};

describe("prepareSourceWorkspace clone arg composition", () => {
	it("keeps the shallow default byte-identical to the pre-git-controls args", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.shallowClone).toEqual(["clone", "--depth", "1", "--branch", "main", REPO_URL, "<ROOT>"]);
		expect(r.shallowCallCount).toBe(1);
	}, 180000);

	it("drops --depth from clone and the sha fetch in full mode", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.fullClone).toEqual(["clone", "--branch", "main", REPO_URL, "<ROOT>"]);
		expect(r.fullCloneHasDepth).toBe(false);
		expect(r.fullFetch).toEqual(["fetch", "origin", SHA]);
	}, 180000);

	it("keeps --depth 1 on the default sha fetch path", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.shallowFetch).toEqual(["fetch", "--depth", "1", "origin", SHA]);
		expect(r.shallowFetchSequence).toEqual(["init", "remote", "fetch", "checkout"]);
	}, 180000);

	it("adds submodule flags to clone and a post-checkout update on the sha path", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.submoduleClone).toEqual([
			"clone",
			"--depth",
			"1",
			"--branch",
			"main",
			"--recurse-submodules",
			"--shallow-submodules",
			REPO_URL,
			"<ROOT>",
		]);
		expect(r.submoduleFetchSequence).toEqual(["init", "remote", "fetch", "checkout", "submodule"]);
		expect(r.submoduleUpdateShallow).toEqual(["submodule", "update", "--init", "--recursive", "--depth", "1"]);
		expect(r.submoduleUpdateFull).toEqual(["submodule", "update", "--init", "--recursive"]);
	}, 180000);

	it("runs git lfs install before the clone and git lfs pull after it", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.lfsSequence).toEqual(["lfs", "clone", "lfs"]);
		expect(r.lfsInstall).toEqual(["lfs", "install"]);
		expect(r.lfsInstallCwd).toBe(true);
		expect(r.lfsPull).toEqual(["lfs", "pull"]);
		expect(r.lfsPullCwd).toBe(true);
		expect(r.lfsShaSequence).toEqual(["lfs", "init", "remote", "fetch", "checkout", "lfs"]);
		expect(r.lfsShaPull).toEqual(["lfs", "pull"]);
	}, 180000);

	it("never invokes git lfs when lfs is disabled", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.noLfsAllModes).toBe(false);
	}, 180000);

	it("composes full history, submodules, and lfs together", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.allModesSequence).toEqual(["lfs", "clone", "lfs"]);
		expect(r.allModesClone).toEqual([
			"clone",
			"--branch",
			"main",
			"--recurse-submodules",
			"--shallow-submodules",
			REPO_URL,
			"<ROOT>",
		]);
		expect(r.allModesCloneHasDepth).toBe(false);
	}, 180000);

	it("fails with a clear git-lfs message before cloning when git-lfs is missing", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.missingLfsError).toMatch(/git-lfs is required/);
		expect(r.missingLfsError).toContain("git: 'lfs' is not a git command");
		expect(r.missingLfsSequence).toEqual(["lfs"]);
	}, 180000);
});
