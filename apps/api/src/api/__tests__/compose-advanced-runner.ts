import { drizzle } from "drizzle-orm/node-postgres";
import { createRunnerDatabase } from "../../db/__tests__/runner-db";
import { setDbProvider } from "../../db/db-provider";
import * as schema from "../../db/schema";

const { pool, drop } = await createRunnerDatabase();
const db = drizzle(pool, { schema });
setDbProvider(async () => db);

const VALID_COMPOSE = 'services:\n  web:\n    image: nginx:alpine\n    ports:\n      - "8080:80"\n';

const run = async () => {
	const { projectComposeRoutes } = await import("../projects/compose");
	const { projectsRoutes } = await import("../projects/index");
	const { createLocalUser, createProject, grantAccess } = await import("../../db/repo");

	const owner = await createLocalUser({ username: "composeowner", password: "password123" });
	const dev = await createLocalUser({ username: "composedev", password: "password123" });
	const project = await createProject({
		name: "ComposeAdvanced",
		sourceType: "upload",
		ownerUserId: owner.id,
	});
	await grantAccess({ resourceType: "project", resourceId: project.id, userId: dev.id, role: "developer" });

	const handle = (path: string, init?: RequestInit) => {
		const req = new Request(`http://localhost${path}`, init);
		(req as any).dequelUser = dev;
		return path.endsWith("/compose") ? projectComposeRoutes.handle(req) : projectsRoutes.handle(req);
	};
	const json = (res: Response) => res.json() as Promise<any>;
	const send = (method: string, body: unknown): RequestInit => ({
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	const patch = (body: unknown) => handle(`/projects/${project.id}`, send("PATCH", body));
	const putCompose = (body: unknown) => handle(`/projects/${project.id}/compose`, send("PUT", body));
	const patchResult = async (body: unknown) => {
		const res = await patch(body);
		return { status: res.status, message: (await json(res)).message };
	};
	const putResult = async (body: unknown) => {
		const res = await putCompose(body);
		return { status: res.status, message: (await json(res)).message };
	};

	const results: any = {};

	const initialRes = await handle(`/projects/${project.id}/compose`);
	const initial = await json(initialRes);
	results.defaults = {
		status: initialRes.status,
		composeMode: initial.data.composeMode,
		composeNetworks: initial.data.composeNetworks,
		composeHasServices: typeof initial.data.compose === "string" && initial.data.compose.includes("services:"),
	};

	const patchRes = await patch({
		composeMode: "raw",
		composeNetworks: ["legacy_net"],
		composeServices: [{ serviceName: "web", env: { FOO: "bar" } }],
	});
	const patchBody = await json(patchRes);
	const roundTrip = await json(await handle(`/projects/${project.id}/compose`));
	const services =
		typeof roundTrip.data.composeServices === "string"
			? JSON.parse(roundTrip.data.composeServices)
			: roundTrip.data.composeServices;
	results.patch = {
		status: patchRes.status,
		composeMode: patchBody.data?.composeMode,
		composeNetworks: patchBody.data?.composeNetworks,
		getComposeMode: roundTrip.data.composeMode,
		getComposeNetworks: roundTrip.data.composeNetworks,
		serviceEnv: services?.find?.((s: any) => s.serviceName === "web")?.env,
	};

	const tooManyKeys = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`KEY_${i}`, "value"]));
	results.patchValidation = {
		badMode: await patchResult({ composeMode: "banana" }),
		networksNotArray: await patchResult({ composeNetworks: "legacy_net" }),
		badNetworkName: await patchResult({ composeNetworks: ["bad name"] }),
		tooManyNetworks: await patchResult({ composeNetworks: ["a", "b", "c", "d", "e", "f"] }),
		badEnvKey: await patchResult({ composeServices: [{ serviceName: "web", env: { "bad-key": "1" } }] }),
		tooManyEnvKeys: await patchResult({ composeServices: [{ serviceName: "web", env: tooManyKeys }] }),
	};

	results.putValidation = {
		missingCompose: await putResult({ composeMode: "raw" }),
		badMode: await putResult({ compose: VALID_COMPOSE, composeMode: "banana" }),
		networksNotArray: await putResult({ compose: VALID_COMPOSE, composeNetworks: "legacy_net" }),
		badNetworkName: await putResult({ compose: VALID_COMPOSE, composeNetworks: ["bad name"] }),
		tooManyNetworks: await putResult({ compose: VALID_COMPOSE, composeNetworks: ["a", "b", "c", "d", "e", "f"] }),
		badEnvKey: await putResult({
			compose: VALID_COMPOSE,
			composeServices: [{ serviceName: "web", env: { "bad-key": "1" } }],
		}),
		tooManyEnvKeys: await putResult({
			compose: VALID_COMPOSE,
			composeServices: [{ serviceName: "web", env: tooManyKeys }],
		}),
	};

	return results;
};

try {
	const results = await run();
	console.log(JSON.stringify(results));
	await drop();
	process.exit(0);
} catch (err: any) {
	console.error(err?.stack ?? String(err));
	await drop();
	process.exit(1);
}
