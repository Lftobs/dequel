import { createHmac } from "node:crypto";
import { mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createRunnerDatabase } from "../../db/__tests__/runner-db";
import { setDbProvider } from "../../db/db-provider";
import * as schema from "../../db/schema";

const { pool, drop } = await createRunnerDatabase();
const db = drizzle(pool, { schema });
setDbProvider(async () => db);

const fileUrl = (relPath: string) => new URL(relPath, import.meta.url).toString();

const enqueuedDeploymentIds: string[] = [];

mock.module(fileUrl("../../orchestrator"), () => ({
	orchestrator: {
		enqueue: mock((deploymentId: string) => {
			enqueuedDeploymentIds.push(deploymentId);
		}),
	},
}));

const createdProjectIds: string[] = [];

const cleanup = async () => {
	await pool.query(`DELETE FROM deployments WHERE project_id = ANY($1::text[])`, [createdProjectIds]);
	for (const projectId of createdProjectIds) {
		await pool.query(`DELETE FROM deployments WHERE project_id = $1`, [projectId]);
		await pool.query(`DELETE FROM environments WHERE project_id = $1`, [projectId]);
		await pool.query(`DELETE FROM projects WHERE id = $1`, [projectId]);
	}
	await pool.query(`DELETE FROM github_integrations`);
};

const WEBHOOK_SECRET = "whsec_git_controls_runner";
const REPO_URL = "https://github.com/test/git-controls.git";

const shaFor = (seed: number) => seed.toString(16).padStart(40, "0");

const pushPayload = (commitSha: string, files?: Record<string, string[]>) => ({
	ref: "refs/heads/main",
	after: commitSha,
	repository: { clone_url: REPO_URL },
	...(files ? { commits: [{ id: commitSha, ...files }] } : {}),
});

const postWebhook = async (githubRoutes: any, payload: unknown) => {
	const rawBody = JSON.stringify(payload);
	const signature = "sha256=" + createHmac("sha256", WEBHOOK_SECRET).update(rawBody).digest("hex");
	return githubRoutes.handle(
		new Request("http://localhost/github/webhook", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-github-event": "push",
				"x-github-delivery": `delivery-${Math.random().toString(36).slice(2)}`,
				"x-hub-signature-256": signature,
			},
			body: rawBody,
		}),
	);
};

try {
	const { githubRoutes } = await import("../github/index");
	const { createProject, setGithubIntegration } = await import("../../db/repo");
	const { WATCH_PATHS_SKIP_REASON } = await import("../../utils/watch-paths");

	await cleanup();
	await setGithubIntegration({
		clientId: "runner-client-id",
		clientSecret: "runner-client-secret",
		webhookSecret: WEBHOOK_SECRET,
	});

	const watched = await createProject({
		name: "GitControlsWatched",
		sourceType: "git",
		repoUrl: REPO_URL,
		repoBranch: "main",
		watchPaths: ["/src/"],
	});
	createdProjectIds.push(watched.id);
	const unwatched = await createProject({
		name: "GitControlsUnwatched",
		sourceType: "git",
		repoUrl: REPO_URL,
		repoBranch: "main",
	});
	createdProjectIds.push(unwatched.id);

	const results: any = {};
	const json = (res: Response) => res.json() as Promise<any>;

	const projectIdsFor = async (deploymentIds: string[]) => {
		if (deploymentIds.length === 0) return [];
		const rows = await pool.query(`SELECT project_id FROM deployments WHERE id = ANY($1::text[])`, [deploymentIds]);
		return rows.rows.map((row: any) => row.project_id).sort();
	};

	const docsPush = await postWebhook(
		githubRoutes,
		pushPayload(shaFor(1), {
			added: [".github/workflows/ci.yml"],
			modified: ["README.md"],
			removed: [],
		}),
	);
	const docsBody = await json(docsPush);
	results.docsOnlyPush = {
		status: docsPush.status,
		message: docsBody.message,
		deploymentCount: docsBody.data?.deploymentIds?.length,
		deployedProjects: await projectIdsFor(docsBody.data?.deploymentIds ?? []),
		skipped: docsBody.data?.skipped,
	};

	const srcPush = await postWebhook(
		githubRoutes,
		pushPayload(shaFor(2), {
			added: ["src/server.ts"],
			modified: ["/SRC/shared/utils.ts"],
			removed: [],
		}),
	);
	const srcBody = await json(srcPush);
	results.srcPush = {
		status: srcPush.status,
		message: srcBody.message,
		deploymentCount: srcBody.data?.deploymentIds?.length,
		skippedCount: srcBody.data?.skipped?.length,
		deployedProjects: await projectIdsFor(srcBody.data?.deploymentIds ?? []),
	};

	const tagPush = await postWebhook(githubRoutes, pushPayload(shaFor(3)));
	const tagBody = await json(tagPush);
	results.payloadWithoutFiles = {
		status: tagPush.status,
		message: tagBody.message,
		deploymentCount: tagBody.data?.deploymentIds?.length,
		skippedCount: tagBody.data?.skipped?.length,
	};

	results.watchedProjectRow = {
		watchPaths: watched.watchPaths,
		cloneMode: watched.gitCloneMode,
		submodules: watched.gitSubmodules,
		lfs: watched.gitLfs,
		unwatchedWatchPaths: unwatched.watchPaths,
	};
	results.skipReasonConstant = WATCH_PATHS_SKIP_REASON;
	results.enqueued = enqueuedDeploymentIds.length;

	console.log(JSON.stringify(results));
} catch (error) {
	console.error(error);
	process.exitCode = 1;
} finally {
	await cleanup();
	await drop();
}
