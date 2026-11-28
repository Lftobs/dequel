import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = () =>
	exec("bun", ["run", "src/api/__tests__/github-webhook-runner.ts"], {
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

describe("github push webhook watch paths", () => {
	it("skips watched projects when no changed file matches and reports the reason", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.docsOnlyPush.status).toBe(200);
		expect(r.docsOnlyPush.message).toBe("Deployments triggered; some projects skipped");
		expect(r.docsOnlyPush.skipped).toEqual([
			{
				projectId: expect.any(String),
				name: "GitControlsWatched",
				reason: r.skipReasonConstant,
			},
		]);
		expect(r.docsOnlyPush.deployedProjects).toHaveLength(1);
		expect(r.docsOnlyPush.deployedProjects).not.toContain(r.docsOnlyPush.skipped[0].projectId);
		expect(r.skipReasonConstant).toContain("watch path");
	}, 180000);

	it("deploys every project when a changed file matches a watch path", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.srcPush.status).toBe(200);
		expect(r.srcPush.message).toBe("Deployments triggered");
		expect(r.srcPush.deploymentCount).toBe(2);
		expect(r.srcPush.skippedCount).toBe(0);
	}, 180000);

	it("ignores watch paths when the payload carries no changed files", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.payloadWithoutFiles.status).toBe(200);
		expect(r.payloadWithoutFiles.message).toBe("Deployments triggered");
		expect(r.payloadWithoutFiles.deploymentCount).toBe(2);
		expect(r.payloadWithoutFiles.skippedCount).toBe(0);
	}, 180000);

	it("persists git controls on the project row", async () => {
		const { stdout } = await run();
		const r = parse(stdout);
		expect(r.watchedProjectRow).toEqual({
			watchPaths: ["/src/"],
			cloneMode: "shallow",
			submodules: false,
			lfs: false,
			unwatchedWatchPaths: [],
		});
		expect(r.enqueued).toBe(5);
	}, 180000);
});
