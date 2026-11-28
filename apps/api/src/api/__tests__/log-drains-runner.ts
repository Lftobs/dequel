import { mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createRunnerDatabase } from "../../db/__tests__/runner-db";
import { setDbProvider } from "../../db/db-provider";
import * as schema from "../../db/schema";

const { pool, drop } = await createRunnerDatabase();
const db = drizzle(pool, { schema });
setDbProvider(async () => db);

const fileUrl = (relPath: string) => new URL(relPath, import.meta.url).toString();

const failingUrls = new Set<string>();

mock.module(fileUrl("../../utils/docker-run"), () => ({
	getDockerTargetArgs: mock(() => []),
	dockerRun: mock(() => Promise.resolve("")),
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
	body: string;
	headers: Record<string, string>;
}
const fetchCalls: CapturedFetch[] = [];
globalThis.fetch = (async (input: any, init?: any) => {
	const url = typeof input === "string" ? input : (input?.url ?? "");
	fetchCalls.push({ url, body: String(init?.body ?? ""), headers: init?.headers ?? {} });
	if (failingUrls.has(url)) return new Response("boom", { status: 500 });
	return new Response("ok", { status: 200 });
}) as any;

const asUser = (user: unknown, path: string, init?: RequestInit) => {
	const req = new Request(`http://localhost${path}`, init);
	if (user) (req as any).dequelUser = user;
	return req;
};
const json = (res: Response) => res.json() as Promise<any>;
const postBody = (data: unknown): RequestInit => ({
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify(data),
});
const patchBody = (data: unknown): RequestInit => ({
	method: "PATCH",
	headers: { "content-type": "application/json" },
	body: JSON.stringify(data),
});

try {
	const { logDrainsRoutes } = await import("../../api/log-drains/index");
	const {
		createDeployment,
		createEnvironment,
		createLocalUser,
		createProject,
		findOrCreatePamUser,
		getLogDrainById,
		getOrCreateProductionEnvironment,
		grantAccess,
		listLogDrainDeliveries,
		updateDeploymentStatus,
	} = await import("../../db/repo");
	const { createLogDrain, recordLogDrainDelivery } = await import("../../db/repo/log-drains");
	const { ensureLocalServer } = await import("../../db/repo/servers");

	await ensureLocalServer();

	const root = await findOrCreatePamUser("DrainsRoutesRoot");
	const devUser = await createLocalUser({ username: "draindev", password: "password123", displayName: "Drain Dev" });
	const viewUser = await createLocalUser({ username: "drainview", password: "password123" });
	const outUser = await createLocalUser({ username: "drainout", password: "password123" });

	const proj = await createProject({
		name: "DrainsRoutesProject",
		sourceType: "git",
		repoUrl: "https://github.com/test/drains-routes.git",
		ownerUserId: root.id,
	});
	const projOther = await createProject({ name: "DrainsRoutesOther", ownerUserId: root.id });
	await grantAccess({ resourceType: "project", resourceId: proj.id, userId: devUser.id, role: "developer" });
	await grantAccess({ resourceType: "project", resourceId: proj.id, userId: viewUser.id, role: "viewer" });

	const production = await getOrCreateProductionEnvironment(proj.id);
	const staging = await createEnvironment(proj.id, { name: "Staging", slug: "staging" });
	const otherProduction = await getOrCreateProductionEnvironment(projOther.id);

	const dep = await createDeployment({
		projectId: proj.id,
		serverId: "local",
		sourceType: "git",
		sourceRef: "https://github.com/test/drains-routes.git",
		environmentId: production.id,
	});
	await updateDeploymentStatus(dep.id, "running", { containerName: "drains-routes-ctr" });

	const handle = (user: unknown, path: string, init?: RequestInit) => logDrainsRoutes.handle(asUser(user, path, init));
	const drainBody = (extra: Record<string, unknown> = {}) => ({
		name: "Axiom",
		url: "https://api.axiom.co/collect",
		secret: "drain-secret-1",
		environmentId: production.id,
		...extra,
	});
	const postDrain = (user: unknown, projectId: string, data: unknown) =>
		handle(user, `/projects/${projectId}/log-drains`, postBody(data));

	const results: any = {};

	const devCreateRes = await postDrain(devUser, proj.id, drainBody());
	const devDrain = (await json(devCreateRes)).data;
	const viewerCreateRes = await postDrain(viewUser, proj.id, drainBody({ name: "Blocked" }));
	const outsiderCreateRes = await postDrain(outUser, proj.id, drainBody({ name: "Nope" }));
	const devListRes = await handle(devUser, `/projects/${proj.id}/log-drains`);
	const devList = (await json(devListRes)).data;
	const viewerListRes = await handle(viewUser, `/projects/${proj.id}/log-drains`);
	const outsiderListRes = await handle(outUser, `/projects/${proj.id}/log-drains`);
	const viewerPatchRes = await handle(viewUser, `/log-drains/${devDrain.id}`, patchBody({ name: "Nope" }));
	const viewerDeleteRes = await handle(viewUser, `/log-drains/${devDrain.id}`, { method: "DELETE" });
	const viewerTestRes = await handle(viewUser, `/log-drains/${devDrain.id}/test`, { method: "POST" });
	const viewerDeliveriesRes = await handle(viewUser, `/log-drains/${devDrain.id}/deliveries`);
	const outsiderDeliveriesRes = await handle(outUser, `/log-drains/${devDrain.id}/deliveries`);
	results.guards = {
		devCreateStatus: devCreateRes.status,
		createdHasSecretFlag: devDrain?.hasSecret === true,
		createdEchoesNoSecret: devDrain?.secret === undefined && devDrain?.secretEncrypted === undefined,
		viewerCreateStatus: viewerCreateRes.status,
		outsiderCreateStatus: outsiderCreateRes.status,
		outsiderCreateMessage: (await json(outsiderCreateRes)).message,
		devListStatus: devListRes.status,
		listCarriesEnvironment: devList.some((d: any) => d.id === devDrain.id && d.environmentName === "Production"),
		viewerListStatus: viewerListRes.status,
		outsiderListStatus: outsiderListRes.status,
		viewerPatchStatus: viewerPatchRes.status,
		viewerDeleteStatus: viewerDeleteRes.status,
		viewerTestStatus: viewerTestRes.status,
		viewerDeliveriesStatus: viewerDeliveriesRes.status,
		outsiderDeliveriesStatus: outsiderDeliveriesRes.status,
	};

	const httpUrl = await postDrain(devUser, proj.id, drainBody({ name: "Http", url: "http://api.axiom.co/collect" }));
	const garbageUrl = await postDrain(devUser, proj.id, drainBody({ name: "Garbage", url: "not a url" }));
	const crossEnv = await postDrain(devUser, proj.id, drainBody({ name: "Cross", environmentId: otherProduction.id }));
	const duplicate = await postDrain(devUser, proj.id, drainBody({ name: "Axiom" }));
	const tooFast = await postDrain(devUser, proj.id, drainBody({ name: "Fast", batchSeconds: 3 }));
	const tooSlow = await postDrain(devUser, proj.id, drainBody({ name: "Slow", batchSeconds: 301 }));
	const reservedHeader = await postDrain(
		devUser,
		proj.id,
		drainBody({ name: "Reserved", extraHeaders: { "x-dequel-signature": "nope" } }),
	);
	const missingName = await postDrain(devUser, proj.id, { url: "https://api.axiom.co/collect" });
	const missingUrl = await postDrain(devUser, proj.id, { name: "Nameless" });
	const badPatch = await handle(
		devUser,
		`/log-drains/${devDrain.id}`,
		patchBody({ url: "http://api.axiom.co/collect" }),
	);
	results.validation = {
		httpStatus: httpUrl.status,
		httpMessage: (await json(httpUrl)).message,
		garbageStatus: garbageUrl.status,
		crossEnvStatus: crossEnv.status,
		crossEnvMessage: (await json(crossEnv)).message,
		duplicateStatus: duplicate.status,
		duplicateMessage: (await json(duplicate)).message,
		tooFastStatus: tooFast.status,
		tooSlowStatus: tooSlow.status,
		batchMessage: (await json(tooFast)).message,
		reservedHeaderStatus: reservedHeader.status,
		reservedHeaderMessage: (await json(reservedHeader)).message,
		missingNameStatus: missingName.status,
		missingUrlStatus: missingUrl.status,
		badPatchStatus: badPatch.status,
	};

	const renamedRes = await handle(
		devUser,
		`/log-drains/${devDrain.id}`,
		patchBody({ name: "Axiom v2", batchSeconds: 30, enabled: false }),
	);
	const renamed = (await json(renamedRes)).data;
	const secretClearedRes = await handle(devUser, `/log-drains/${devDrain.id}`, patchBody({ secret: null }));
	const secretCleared = (await json(secretClearedRes)).data;
	const secretRotatedRes = await handle(devUser, `/log-drains/${devDrain.id}`, patchBody({ secret: "rotated" }));
	const secretRotated = (await json(secretRotatedRes)).data;

	const fetchBeforeTest = fetchCalls.length;
	const testRes = await handle(devUser, `/log-drains/${devDrain.id}/test`, { method: "POST" });
	const testOutcome = (await json(testRes)).data;
	const testPost = fetchCalls.at(-1);
	const testDeliveries = await handle(devUser, `/log-drains/${devDrain.id}/deliveries`);
	const testDeliveryList = (await json(testDeliveries)).data;

	failingUrls.add("https://api.axiom.co/collect");
	const failedTestRes = await handle(devUser, `/log-drains/${devDrain.id}/test`, { method: "POST" });
	const failedTestOutcome = (await json(failedTestRes)).data;
	const failedFetchCount = fetchCalls.length - fetchBeforeTest;
	failingUrls.clear();

	results.patchAndTest = {
		patchStatus: renamedRes.status,
		patchApplied: renamed?.name === "Axiom v2" && renamed?.batchSeconds === 30 && renamed?.enabled === false,
		secretCleared: secretCleared?.hasSecret === false,
		secretRotated: secretRotated?.hasSecret === true,
		testStatus: testRes.status,
		testDelivered: testOutcome?.status === "delivered",
		testResponseStatus: testOutcome?.responseStatus === 200,
		testAttempts: testOutcome?.attempts === 1,
		testSentOneBatch: Boolean(testPost && JSON.parse(testPost.body).lines?.[0]?.startsWith("dequel log drain test")),
		testSignatureRotated: testPost?.headers?.["x-dequel-signature"] !== undefined,
		testDeliveryRecorded: testDeliveryList?.[0]?.status === "delivered" && testDeliveryList?.[0]?.lines === 1,
		failedTestDelivered: failedTestOutcome?.status === "failed",
		failedTestResponseStatus: failedTestOutcome?.responseStatus === 500,
		failedTestFetchAttempts: failedFetchCount === 4,
		deliveriesNewestFirst: testDeliveryList?.[0]?.id === testOutcome?.deliveryId,
	};

	const pruneDrain = await createLogDrain(proj.id, {
		name: "Chatty",
		url: "https://logs.example.com/chatty",
		environmentId: staging.id,
	});
	const insertedIds: string[] = [];
	for (let i = 0; i < 105; i++) {
		const delivery = await recordLogDrainDelivery(pruneDrain.id, {
			status: "failed",
			lines: 0,
			attempts: 0,
			lastError: "Endpoint returned 500",
			responseStatus: 500,
		});
		insertedIds.push(delivery.id);
	}
	const pruneListRes = await handle(devUser, `/log-drains/${pruneDrain.id}/deliveries`);
	const pruneList = (await json(pruneListRes)).data;
	const pruneAll = await listLogDrainDeliveries(pruneDrain.id, 200);
	const pruneIds = new Set(pruneAll.map((d) => d.id));
	results.prune = {
		cappedAtHundred: pruneAll.length === 100,
		oldestPruned: !pruneIds.has(insertedIds[0]) && !pruneIds.has(insertedIds[4]),
		newestKept: pruneIds.has(insertedIds[104]),
		routeListCapped: pruneList.length === 50,
		listStatus: pruneListRes.status,
	};

	const deleteRes = await handle(devUser, `/log-drains/${pruneDrain.id}`, { method: "DELETE" });
	const deleted = await getLogDrainById(pruneDrain.id);
	const deliveriesAfterDelete = await listLogDrainDeliveries(pruneDrain.id);
	results.deleteCascade = {
		deleteStatus: deleteRes.status,
		drainGone: deleted === null,
		deliveriesGone: deliveriesAfterDelete.length === 0,
	};

	console.log(JSON.stringify(results));
} catch (err: any) {
	console.error(err?.stack ?? String(err));
	await drop();
	process.exit(1);
} finally {
	await drop();
}
