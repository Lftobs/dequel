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

const containerLogs: Record<string, string> = {
	"drains-prod-ctr": "prod-line-1\nprod-line-2",
	"drains-staging-ctr": "staging-line-1",
	"drains-ssh-ctr": "ssh-line-1\nssh-line-2",
};
const failingUrls = new Set<string>();
const dockerRunCalls: any[][] = [];
let dockerRunBehavior: (cmd: string, args: string[], server: any) => Promise<string> = (cmd, args) => {
	const container = args.find((arg: any) => typeof arg === "string" && containerLogs[arg] !== undefined);
	return Promise.resolve(container ? containerLogs[container] : "");
};

mock.module(fileUrl("../../utils/docker-run"), () => ({
	getDockerTargetArgs: mock(() => []),
	dockerRun: mock((...args: any[]) => {
		dockerRunCalls.push(args);
		return dockerRunBehavior(args[0], args[1], args[2]);
	}),
	dockerRunTry: mock(() => Promise.resolve("")),
	dockerRunStream: mock(() => null),
	dockerRunWithStdin: mock(async () => ({ code: 0, stdout: "", stderr: "" })),
	dockerExec: mock(() => Promise.resolve({ code: 0, stdout: "", stderr: "" })),
	dockerExecStream: mock(() => null),
	dockerExecWithStdin: mock(async () => ({ code: 0, stdout: "", stderr: "" })),
	ensureContainerRemoved: mock(() => Promise.resolve()),
	ensureVolumeRemoved: mock(() => Promise.resolve()),
}));

interface CapturedFetch {
	url: string;
	headers: Record<string, string>;
	body: string;
}
const fetchCalls: CapturedFetch[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
	const url = typeof input === "string" ? input : (input?.url ?? "");
	fetchCalls.push({ url, headers: init?.headers ?? {}, body: String(init?.body ?? "") });
	if (failingUrls.has(url)) return new Response("boom", { status: 500 });
	return new Response("ok", { status: 200 });
}) as any;

const isIso = (value: unknown) => typeof value === "string" && !Number.isNaN(Date.parse(value));
const tailCallsFor = (container: string) =>
	dockerRunCalls.filter((call) => call[1]?.[3] === container || call[1]?.includes(container));
const postsFor = (urlSuffix: string) => fetchCalls.filter((call) => call.url.endsWith(urlSuffix));

try {
	const { runDrainBatch } = await import("../../monitoring/log-drains");
	const {
		createDeployment,
		createEnvironment,
		createProject,
		createServer,
		findOrCreatePamUser,
		getLogDrainById,
		getOrCreateProductionEnvironment,
		listLogDrainDeliveries,
		updateDeploymentStatus,
		updateServerStatus,
	} = await import("../../db/repo");
	const { createLogDrain } = await import("../../db/repo/log-drains");
	const { ensureLocalServer } = await import("../../db/repo/servers");

	await ensureLocalServer();

	const root = await findOrCreatePamUser("DrainsRoot");
	const proj = await createProject({
		name: "DrainsProject",
		sourceType: "git",
		repoUrl: "https://github.com/test/drains-project.git",
		ownerUserId: root.id,
	});
	const production = await getOrCreateProductionEnvironment(proj.id);
	const staging = await createEnvironment(proj.id, { name: "Staging", slug: "staging" });
	const remote = await createEnvironment(proj.id, { name: "Remote", slug: "remote" });

	const depProd = await createDeployment({
		projectId: proj.id,
		serverId: "local",
		sourceType: "git",
		sourceRef: "https://github.com/test/drains-project.git",
		environmentId: production.id,
	});
	await updateDeploymentStatus(depProd.id, "running", { containerName: "drains-prod-ctr" });
	const depStaging = await createDeployment({
		projectId: proj.id,
		serverId: "local",
		sourceType: "git",
		sourceRef: "https://github.com/test/drains-project.git",
		environmentId: staging.id,
	});
	await updateDeploymentStatus(depStaging.id, "running", { containerName: "drains-staging-ctr" });

	const sshServer = await createServer({
		name: "NodeOne",
		host: "203.0.113.20",
		port: 22,
		mode: "ssh",
		sshUser: "root",
	});
	await updateServerStatus(sshServer.id, "connected");
	const depSsh = await createDeployment({
		projectId: proj.id,
		serverId: sshServer.id,
		sourceType: "git",
		sourceRef: "https://github.com/test/drains-project.git",
		environmentId: remote.id,
	});
	await updateDeploymentStatus(depSsh.id, "running", { containerName: "drains-ssh-ctr" });

	const prodDrain = await createLogDrain(proj.id, {
		name: "Prod",
		url: "https://logs.example.com/prod",
		secret: "drain-secret-1",
		extraHeaders: { "x-custom-token": "abc123" },
		environmentId: production.id,
	});
	const stagingDrain = await createLogDrain(proj.id, {
		name: "Staging",
		url: "https://logs.example.com/staging",
		secret: "drain-secret-2",
		environmentId: staging.id,
	});
	const sshDrain = await createLogDrain(proj.id, {
		name: "Remote",
		url: "https://logs.example.com/remote",
		environmentId: remote.id,
	});
	const brokenDrain = await createLogDrain(proj.id, {
		name: "Broken",
		url: "https://logs.example.com/broken",
		secret: "drain-secret-broken",
		environmentId: production.id,
	});

	const fresh = async (id: string) => (await getLogDrainById(id))!;
	const deliveries = async (id: string) => (await listLogDrainDeliveries(id, 200))[0];

	const results: any = {};

	const fetchCountBeforeProd = fetchCalls.length;
	await runDrainBatch(await fresh(prodDrain.id));
	const prodTail = tailCallsFor("drains-prod-ctr").at(-1)!;
	const prodPost = postsFor("/prod").at(-1)!;
	const prodBody = JSON.parse(prodPost.body);
	const expectedSig = createHmac("sha256", "drain-secret-1").update(prodPost.body).digest("hex");
	const prodDelivery = await deliveries(prodDrain.id);
	const persistedCursor = (await fresh(prodDrain.id)).lastCursor;
	results.delivery = {
		postsSent: postsFor("/prod").length === 1 && fetchCalls.length > fetchCountBeforeProd,
		tailThroughTransport: prodTail[0] === "docker" && prodTail[1]?.[0] === "logs" && prodTail[2]?.id === "local",
		sinceIsIsoCursor: isIso(prodTail[1]?.[2]),
		bodyLines: prodBody.lines,
		bodyProject: prodBody.project?.id === proj.id && prodBody.project?.name === "DrainsProject",
		bodyEnvironment: prodBody.environment?.id === production.id,
		bodyContainer: prodBody.container === "drains-prod-ctr",
		signatureVerifies: prodPost.headers["x-dequel-signature"] === expectedSig,
		extraHeaderSent: prodPost.headers["x-custom-token"] === "abc123",
		deliveryRecorded:
			prodDelivery?.status === "delivered" &&
			prodDelivery?.lines === 2 &&
			prodDelivery?.attempts === 1 &&
			prodDelivery?.responseStatus === 200,
		cursorPersisted: isIso(persistedCursor),
	};

	await runDrainBatch(await fresh(prodDrain.id));
	const secondTail = tailCallsFor("drains-prod-ctr").at(-1)!;
	results.cursorContinuity = {
		resumesFromPersistedCursor: secondTail[1]?.[2] === persistedCursor,
	};

	containerLogs["drains-prod-ctr"] = "";
	const fetchBeforeEmpty = fetchCalls.length;
	const cursorBeforeEmpty = (await fresh(prodDrain.id)).lastCursor;
	await runDrainBatch(await fresh(prodDrain.id));
	results.emptyWindow = {
		noPostAttempted: fetchCalls.length === fetchBeforeEmpty,
		cursorStillAdvances: (await fresh(prodDrain.id)).lastCursor! > cursorBeforeEmpty!,
	};
	containerLogs["drains-prod-ctr"] = "prod-line-1\nprod-line-2";

	await runDrainBatch(await fresh(stagingDrain.id));
	const stagingTail = tailCallsFor("drains-staging-ctr").at(-1)!;
	const stagingPost = postsFor("/staging").at(-1)!;
	const stagingBody = JSON.parse(stagingPost.body);
	const prodPostsIncludeStaging = postsFor("/prod").some((call) => call.body.includes("staging-line-1"));
	results.environmentFilter = {
		stagingTailsItsDeployment: stagingTail[1]?.[3] === "drains-staging-ctr",
		stagingLinesOnly: Array.isArray(stagingBody.lines) && stagingBody.lines.join() === "staging-line-1",
		stagingEnvInBody: stagingBody.environment?.id === staging.id,
		prodDrainNeverSawStaging: !prodPostsIncludeStaging,
	};

	await runDrainBatch(await fresh(sshDrain.id));
	const sshTail = tailCallsFor("drains-ssh-ctr").at(-1)!;
	const sshPost = postsFor("/remote").at(-1)!;
	results.sshTransport = {
		tailThroughSshServer: sshTail[2]?.id === sshServer.id && sshTail[2]?.mode === "ssh",
		sincePassedOnSsh: isIso(sshTail[1]?.[2]),
		noSignatureWhenSecretless: sshPost.headers["x-dequel-signature"] === undefined,
		sshLinesDelivered: JSON.parse(sshPost.body).lines.join() === "ssh-line-1,ssh-line-2",
	};

	failingUrls.add("https://logs.example.com/broken");
	await runDrainBatch(await fresh(brokenDrain.id));
	const brokenDelivery = await deliveries(brokenDrain.id);
	const prodFetchesBeforeSweep = postsFor("/prod").length;
	await runDrainBatch(await fresh(prodDrain.id));
	const healthyDelivery = await deliveries(prodDrain.id);
	results.failedEndpoint = {
		statusFailed: brokenDelivery?.status === "failed",
		attemptsCapped: brokenDelivery?.attempts === 3,
		responseStatusRecorded: brokenDelivery?.responseStatus === 500,
		errorNamesStatus: (brokenDelivery?.lastError ?? "").includes("500"),
		fetchRetriedThrice: postsFor("/broken").length === 3,
		cursorAdvancedAfterFailure: isIso((await fresh(brokenDrain.id)).lastCursor),
		neverBlocksOtherDrains:
			postsFor("/prod").length > prodFetchesBeforeSweep && healthyDelivery?.status === "delivered",
	};

	await updateServerStatus(sshServer.id, "disconnected");
	const fetchBeforeOffline = fetchCalls.length;
	await runDrainBatch(await fresh(sshDrain.id));
	const offlineDelivery = await deliveries(sshDrain.id);
	results.offlineNode = {
		statusFailed: offlineDelivery?.status === "failed",
		namesNode: (offlineDelivery?.lastError ?? "").includes("NodeOne"),
		saysOffline: (offlineDelivery?.lastError ?? "").includes("offline"),
		noPostAttempted: fetchCalls.length === fetchBeforeOffline,
	};

	await updateServerStatus(sshServer.id, "connected");
	const priorBehavior = dockerRunBehavior;
	dockerRunBehavior = (cmd, args) => {
		if (args.includes("drains-ssh-ctr")) return Promise.reject(new Error("ssh: connect to host timed out"));
		return priorBehavior(cmd, args);
	};
	await runDrainBatch(await fresh(sshDrain.id));
	const transportDelivery = await deliveries(sshDrain.id);
	results.transportFailure = {
		statusFailed: transportDelivery?.status === "failed",
		namesNode: (transportDelivery?.lastError ?? "").includes("NodeOne"),
		carriesMessage: (transportDelivery?.lastError ?? "").includes("ssh: connect to host timed out"),
	};

	const { logDrainScheduler } = await import("../../monitoring/log-drains");
	const windowDrain = await createLogDrain(proj.id, {
		name: "Windowed",
		url: "https://logs.example.com/windowed",
		secret: "drain-secret-window",
		environmentId: production.id,
		batchSeconds: 5,
	});
	const windowPostsBefore = postsFor("/windowed").length;
	await (logDrainScheduler as any).tick();
	const firedOnFirstTick = postsFor("/windowed").length === windowPostsBefore + 1;
	const callsAfterFirstTick = dockerRunCalls.length + fetchCalls.length;
	await (logDrainScheduler as any).tick();
	const heldDuringWindow = dockerRunCalls.length + fetchCalls.length === callsAfterFirstTick;
	await new Promise((resolve) => setTimeout(resolve, 5200));
	await (logDrainScheduler as any).tick();
	results.schedulerWindow = {
		firedOnFirstTick,
		heldDuringWindow,
		firedAgainAfterWindow: postsFor("/windowed").length === windowPostsBefore + 2,
		windowedDeliveryDelivered: (await deliveries(windowDrain.id))?.status === "delivered",
	};

	console.log(JSON.stringify(results));
} catch (err: any) {
	console.error(err?.stack ?? String(err));
	await drop();
	process.exit(1);
} finally {
	await drop();
}
