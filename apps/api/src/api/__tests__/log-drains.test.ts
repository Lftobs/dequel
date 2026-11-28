import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

const run = (runner: string) =>
	exec("bun", ["run", `src/api/__tests__/${runner}`], {
		cwd: `${import.meta.dir}/../../..`,
		timeout: 180000,
		env: {
			...process.env,
			TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://dequel:dequel@localhost:5433/dequel",
			QUEUE_RETRY_BASE_MS: "1",
		},
	});

const parse = (stdout: string) => {
	const lines = stdout.trim().split("\n");
	return JSON.parse(lines[lines.length - 1]);
};

describe("log drains api", () => {
	it("enforces guards and validates create payloads", async () => {
		const r = parse((await run("log-drains-runner.ts")).stdout);
		expect(r.guards).toEqual({
			devCreateStatus: 201,
			createdHasSecretFlag: true,
			createdEchoesNoSecret: true,
			viewerCreateStatus: 403,
			outsiderCreateStatus: 404,
			outsiderCreateMessage: "Project not found",
			devListStatus: 200,
			listCarriesEnvironment: true,
			viewerListStatus: 200,
			outsiderListStatus: 404,
			viewerPatchStatus: 403,
			viewerDeleteStatus: 403,
			viewerTestStatus: 403,
			viewerDeliveriesStatus: 200,
			outsiderDeliveriesStatus: 404,
		});
		expect(r.validation).toEqual({
			httpStatus: 400,
			httpMessage: "url must be a valid https endpoint",
			garbageStatus: 400,
			crossEnvStatus: 400,
			crossEnvMessage: "Environment does not belong to this project",
			duplicateStatus: 400,
			duplicateMessage: "A drain with this name already exists in the project",
			tooFastStatus: 400,
			tooSlowStatus: 400,
			batchMessage: "batch_seconds must be an integer between 5 and 300",
			reservedHeaderStatus: 400,
			reservedHeaderMessage: 'extra header "x-dequel-signature" is reserved',
			missingNameStatus: 400,
			missingUrlStatus: 400,
			badPatchStatus: 400,
		});
	}, 180000);

	it("patches drains, rotates secrets, and sends one test batch", async () => {
		const r = parse((await run("log-drains-runner.ts")).stdout);
		expect(r.patchAndTest).toEqual({
			patchStatus: 200,
			patchApplied: true,
			secretCleared: true,
			secretRotated: true,
			testStatus: 200,
			testDelivered: true,
			testResponseStatus: true,
			testAttempts: true,
			testSentOneBatch: true,
			testSignatureRotated: true,
			testDeliveryRecorded: true,
			failedTestDelivered: true,
			failedTestResponseStatus: true,
			failedTestFetchAttempts: true,
			deliveriesNewestFirst: true,
		});
	}, 180000);

	it("prunes delivery history beyond 100 and cascades on delete", async () => {
		const r = parse((await run("log-drains-runner.ts")).stdout);
		expect(r.prune).toEqual({
			cappedAtHundred: true,
			oldestPruned: true,
			newestKept: true,
			routeListCapped: true,
			listStatus: 200,
		});
		expect(r.deleteCascade).toEqual({
			deleteStatus: 200,
			drainGone: true,
			deliveriesGone: true,
		});
	}, 180000);

	it("tails new output through the transport and posts signed batches", async () => {
		const r = parse((await run("log-drains-engine-runner.ts")).stdout);
		expect(r.delivery).toEqual({
			postsSent: true,
			tailThroughTransport: true,
			sinceIsIsoCursor: true,
			bodyLines: ["prod-line-1", "prod-line-2"],
			bodyProject: true,
			bodyEnvironment: true,
			bodyContainer: true,
			signatureVerifies: true,
			extraHeaderSent: true,
			deliveryRecorded: true,
			cursorPersisted: true,
		});
		expect(r.cursorContinuity).toEqual({ resumesFromPersistedCursor: true });
		expect(r.emptyWindow).toEqual({ noPostAttempted: true, cursorStillAdvances: true });
	}, 180000);

	it("scopes drains to their environment's deployment", async () => {
		const r = parse((await run("log-drains-engine-runner.ts")).stdout);
		expect(r.environmentFilter).toEqual({
			stagingTailsItsDeployment: true,
			stagingLinesOnly: true,
			stagingEnvInBody: true,
			prodDrainNeverSawStaging: true,
		});
	}, 180000);

	it("delivers through the ssh transport without a signature when secretless", async () => {
		const r = parse((await run("log-drains-engine-runner.ts")).stdout);
		expect(r.sshTransport).toEqual({
			tailThroughSshServer: true,
			sincePassedOnSsh: true,
			noSignatureWhenSecretless: true,
			sshLinesDelivered: true,
		});
	}, 180000);

	it("records failed deliveries after retries without blocking other drains", async () => {
		const r = parse((await run("log-drains-engine-runner.ts")).stdout);
		expect(r.failedEndpoint).toEqual({
			statusFailed: true,
			attemptsCapped: true,
			responseStatusRecorded: true,
			errorNamesStatus: true,
			fetchRetriedThrice: true,
			cursorAdvancedAfterFailure: true,
			neverBlocksOtherDrains: true,
		});
	}, 180000);

	it("names offline ssh nodes in failed deliveries", async () => {
		const r = parse((await run("log-drains-engine-runner.ts")).stdout);
		expect(r.offlineNode).toEqual({
			statusFailed: true,
			namesNode: true,
			saysOffline: true,
			noPostAttempted: true,
		});
		expect(r.transportFailure).toEqual({
			statusFailed: true,
			namesNode: true,
			carriesMessage: true,
		});
	}, 180000);

	it("batches one delivery per batch window from the scheduler tick", async () => {
		const r = parse((await run("log-drains-engine-runner.ts")).stdout);
		expect(r.schedulerWindow).toEqual({
			firedOnFirstTick: true,
			heldDuringWindow: true,
			firedAgainAfterWindow: true,
			windowedDeliveryDelivered: true,
		});
	}, 180000);
});
