import { mock } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const fileUrl = (relPath: string) => new URL(relPath, import.meta.url).toString();

const originalChildProcess = await import("node:child_process");
const originalFsPromises = await import("node:fs/promises");
const originalProcessExec = await import("../../utils/process-exec");
const originalDockerRun = await import("../../utils/docker-run");

const spawnCalls: { cmd: string; args: string[] }[] = [];
const missingNetworks = new Set<string>();
let recordWrites = false;
const writtenFiles: string[] = [];

mock.module("node:child_process", () => ({
	...originalChildProcess,
	spawn: (cmd: string, args: string[]) => {
		spawnCalls.push({ cmd, args });
		const child: any = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.stdout.setEncoding = () => {};
		child.stderr.setEncoding = () => {};
		child.kill = () => {};
		child.pid = 4242;
		setImmediate(() => child.emit("close", 0));
		return child;
	},
}));

mock.module(fileUrl("../../utils/process-exec"), () => ({
	...originalProcessExec,
	safeSpawn: mock(async (cmd: string, args: string[]) => {
		if (args[0] === "inspect") {
			const marker = args.indexOf("{{.Name}}|{{.State.Status}}");
			const names = marker >= 0 ? args.slice(marker + 1) : [];
			return {
				code: 0,
				stdout: names.map((name) => `/${name}|running`).join("\n"),
				stderr: "",
			};
		}
		return { code: 0, stdout: "", stderr: "" };
	}),
}));

mock.module(fileUrl("../../utils/docker-run"), () => ({
	...originalDockerRun,
	dockerRun: mock(async (...args: any[]) => {
		const cmdArgs = args[1];
		if (cmdArgs?.[0] === "network" && cmdArgs?.[1] === "inspect" && missingNetworks.has(cmdArgs[2])) {
			throw new Error(`network ${cmdArgs[2]} not found`);
		}
		return "";
	}),
	dockerRunTry: mock(async () => ""),
}));

mock.module("node:fs/promises", () => ({
	...originalFsPromises,
	writeFile: mock(async (path: any, ...rest: any[]) => {
		if (recordWrites) writtenFiles.push(String(path));
		return (originalFsPromises.writeFile as any)(path, ...rest);
	}),
}));

const { buildRawCompose, deployRawCompose } = await import("../compose");
const { deployComposeStack } = await import("../compose-deploy");
const { dockerBin } = await import("../../utils/docker-bin");

const RAW_COMPOSE = `name: mystack
services:
  app:
    image: nginx:alpine
networks:
  legacy:
    external: true
`;

const RAW_WITHOUT_NETWORKS = `name: mystack
services:
  app:
    image: nginx:alpine
`;

const withWorkspace = async (
	composeText: string,
	fn: (dir: string, composePath: string) => Promise<void>,
): Promise<void> => {
	const dir = mkdtempSync(join(tmpdir(), "dequel-raw-runner-"));
	const composePath = join(dir, "docker-compose.yml");
	writeFileSync(composePath, composeText);
	try {
		await fn(dir, realpathSync(composePath));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
};

const results: any = {};

await withWorkspace(RAW_WITHOUT_NETWORKS, async (dir, composePath) => {
	spawnCalls.length = 0;
	recordWrites = true;
	writtenFiles.length = 0;
	const before = readFileSync(composePath, "utf8");
	await deployRawCompose(dir, async () => {});
	recordWrites = false;
	results.deployRawCompose = {
		spawnCount: spawnCalls.length,
		spawnCmd: spawnCalls[0]?.cmd === dockerBin,
		spawnArgs: spawnCalls[0]?.args,
		fileByteIdentical: readFileSync(composePath, "utf8") === before,
		overrideWrites: writtenFiles.filter((p) => p.includes("dequel-")).length,
		envWrites: writtenFiles.filter((p) => p.endsWith(".env")).length,
	};
});

await withWorkspace(RAW_WITHOUT_NETWORKS, async (dir, composePath) => {
	spawnCalls.length = 0;
	await buildRawCompose(dir, async () => {});
	results.buildRawCompose = {
		spawnCount: spawnCalls.length,
		spawnArgs: spawnCalls[0]?.args,
	};
});

await withWorkspace(RAW_COMPOSE, async (dir) => {
	spawnCalls.length = 0;
	writtenFiles.length = 0;
	recordWrites = true;
	const logs: string[] = [];
	const result = await deployComposeStack({
		workspacePath: dir,
		deploymentId: "new1",
		projectId: "proj1",
		projectName: "Raw Project",
		composeMode: "raw",
		composeNetworks: ["legacy"],
		oldDeploymentId: "old1",
		oldStackName: "legacy-stack",
		onLog: async (line) => {
			logs.push(line);
		},
	});
	recordWrites = false;
	const stackDownIdx = logs.indexOf("Raw mode: removing previous stack legacy-stack");
	const deployDownIdx = logs.indexOf("Raw mode: removing previous stack deploy-old1");
	const startIdx = logs.indexOf("Raw mode: starting the stack without renaming or overrides...");
	results.rawDeploy = {
		containerName: result.containerName,
		liveUrl: result.liveUrl,
		warnsRawMode: logs.includes("Raw mode: Dequel will not manage ports, env vars, or domains for this stack."),
		logsDeclaredNetworks: logs.some((l) => l.includes("external network(s) legacy are declared in the compose file")),
		teardownOrder: stackDownIdx >= 0 && deployDownIdx > stackDownIdx && startIdx > deployDownIdx,
		spawnCount: spawnCalls.length,
		spawnWithoutProjectFlag: spawnCalls[0]?.args && !spawnCalls[0].args.includes("-p"),
		overrideWrites: writtenFiles.filter((p) => p.includes("override")).length,
		caddyWrites: writtenFiles.filter((p) => p.endsWith(".caddy")).length,
	};
});

await withWorkspace(RAW_COMPOSE, async (dir) => {
	spawnCalls.length = 0;
	missingNetworks.add("legacy");
	let message: string | null = null;
	try {
		await deployComposeStack({
			workspacePath: dir,
			deploymentId: "new2",
			projectId: "proj2",
			projectName: "Raw Project",
			composeMode: "raw",
			composeNetworks: ["legacy"],
			server: { id: "srv-1", name: "NodeA" } as any,
			onLog: async () => {},
		});
	} catch (e: any) {
		message = e?.message;
	} finally {
		missingNetworks.delete("legacy");
	}
	results.missingNetworkOnNode = { message, spawnCount: spawnCalls.length };
});

await withWorkspace(RAW_COMPOSE, async (dir) => {
	missingNetworks.add("legacy");
	let message: string | null = null;
	try {
		await deployComposeStack({
			workspacePath: dir,
			deploymentId: "new3",
			projectId: "proj3",
			projectName: "Raw Project",
			composeMode: "raw",
			composeNetworks: ["legacy"],
			onLog: async () => {},
		});
	} catch (e: any) {
		message = e?.message;
	} finally {
		missingNetworks.delete("legacy");
	}
	results.missingNetworkLocal = { message };
});

await withWorkspace(RAW_WITHOUT_NETWORKS, async (dir) => {
	spawnCalls.length = 0;
	let message: string | null = null;
	try {
		await deployComposeStack({
			workspacePath: dir,
			deploymentId: "new4",
			projectId: "proj4",
			projectName: "Raw Project",
			composeMode: "raw",
			composeNetworks: ["nope"],
			onLog: async () => {},
		});
	} catch (e: any) {
		message = e?.message;
	}
	results.undeclaredNetwork = { message, spawnCount: spawnCalls.length };
});

console.log(JSON.stringify(results));
process.exit(0);
