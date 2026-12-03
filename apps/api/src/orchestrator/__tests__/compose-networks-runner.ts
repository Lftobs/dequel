import { mock } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateComposeMode, validateComposeNetworks } from "../../utils/project-config";
import type { Server } from "../../types";

const fileUrl = (relPath: string) => new URL(relPath, import.meta.url).toString();

const originalDockerRun = await import("../../utils/docker-run");

const dockerRunCalls: any[][] = [];
const missingNetworks = new Set<string>();

mock.module(fileUrl("../../utils/docker-run"), () => ({
	...originalDockerRun,
	dockerRun: mock((...args: any[]) => {
		dockerRunCalls.push(args);
		const [, cmdArgs] = args;
		if (cmdArgs?.[0] === "network" && cmdArgs?.[1] === "inspect" && missingNetworks.has(cmdArgs[2])) {
			return Promise.reject(new Error(`network ${cmdArgs[2]} not found`));
		}
		return Promise.resolve("");
	}),
}));

const {
	buildComposeNetworkOverrideYaml,
	buildNetworkOverrideForFile,
	findUndeclaredRawNetworks,
	parseComposeNetworkModel,
	verifyExternalNetworks,
} = await import("../compose-networks");

const composeText = `services:
  web:
    networks:
      - default
      - frontend
  db:
    networks:
      frontend:
        aliases:
          - db
  worker:
    network_mode: host
networks:
  legacy:
    external: true
  shared:
    external:
      name: legacy_real
  named:
    external: true
    name: custom_net
  internal:
    ipam:
      driver: default
`;

const model = parseComposeNetworkModel(composeText);
const brokenModel = parseComposeNetworkModel("services: [oops");

const verifyResults: any = {};
missingNetworks.add("legacy");
const namedServer = { id: "srv-1", name: "NodeA" } as Server;
try {
	await verifyExternalNetworks(["legacy"], namedServer);
	verifyResults.namedServer = { resolved: true };
} catch (e: any) {
	verifyResults.namedServer = { message: e?.message };
}
verifyResults.lastCallCarriesServer = dockerRunCalls.at(-1)?.[2] === namedServer;
missingNetworks.delete("legacy");

missingNetworks.add("legacy");
try {
	await verifyExternalNetworks(["legacy"], null);
	verifyResults.localServer = { resolved: true };
} catch (e: any) {
	verifyResults.localServer = { message: e?.message };
}
missingNetworks.delete("legacy");

let silentResolved = false;
try {
	await verifyExternalNetworks(["legacy", "shared"], null);
	silentResolved = true;
} catch {}
verifyResults.silentResolved = silentResolved;

const overrideTmp = mkdtempSync(join(tmpdir(), "dequel-networks-runner-"));
const overrideFile = join(overrideTmp, "docker-compose.yml");
writeFileSync(overrideFile, composeText);
const fileOverrideYaml = await buildNetworkOverrideForFile(overrideFile, ["legacy"]);
const emptyNetworksOverride = await buildNetworkOverrideForFile(overrideFile, []);
rmSync(overrideTmp, { recursive: true, force: true });

const results = {
	overrideYaml: {
		emptyWithoutNetworks: buildComposeNetworkOverrideYaml({ web: ["default"] }, []) === "",
		emptyWithoutServices: buildComposeNetworkOverrideYaml({}, ["legacy"]) === "",
		emptyWithBlankService: buildComposeNetworkOverrideYaml({ "": ["default"] }, ["legacy"]) === "",
		attachesAndDeclares:
			buildComposeNetworkOverrideYaml({ web: ["default"], worker: ["default"] }, ["legacy"]) ===
			"services:\n  web:\n    networks:\n      - default\n      - legacy\n  worker:\n    networks:\n      - default\n      - legacy\nnetworks:\n  legacy:\n    external: true\n",
		dedupesAndTrims:
			buildComposeNetworkOverrideYaml({ web: ["legacy"] }, ["legacy", " legacy ", "shared"]) ===
			"services:\n  web:\n    networks:\n      - legacy\n      - shared\nnetworks:\n  legacy:\n    external: true\n  shared:\n    external: true\n",
	},
	model: {
		serviceNetworks: model.serviceNetworks,
		declaredNetworks: [...model.declaredNetworks].sort(),
		externalNetworks: [...model.externalNetworks].sort(),
		brokenEmpty: brokenModel.declaredNetworks.size === 0 && brokenModel.externalNetworks.size === 0,
	},
	undeclared: {
		reportsMissing: findUndeclaredRawNetworks(["legacy", "legacy_real", "custom_net", "nope"], model),
		allDeclared: findUndeclaredRawNetworks(["legacy", "legacy_real", "custom_net"], model),
	},
	verify: verifyResults,
	validateNetworks: {
		undefined: validateComposeNetworks(undefined),
		null: validateComposeNetworks(null),
		notArray: validateComposeNetworks("legacy"),
		badName: validateComposeNetworks(["bad name"]),
		tooLong: validateComposeNetworks(["a".repeat(65)]),
		tooMany: validateComposeNetworks(["a", "b", "c", "d", "e", "f"]),
		trimsDedupes: validateComposeNetworks([" legacy ", "", "shared", "legacy"]),
		charsetOk: validateComposeNetworks(["a.b_c-1"]),
	},
	validateMode: {
		undefined: validateComposeMode(undefined),
		null: validateComposeMode(null),
		managed: validateComposeMode("managed"),
		raw: validateComposeMode("raw"),
		other: validateComposeMode("verbatim"),
	},
	fileOverride: {
		yaml: fileOverrideYaml,
		emptyWithoutNetworks: emptyNetworksOverride === "",
	},
};

console.log(JSON.stringify(results));
process.exit(0);
