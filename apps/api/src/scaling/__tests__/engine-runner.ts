import { afterAll, beforeEach, describe, expect, it, mock } from "bun:test";

const TEST_DEPLOYMENT = { id: "dep-1", projectId: "proj-1", containerName: "deploy-dep-1" };

const TEST_POLICY = {
	id: "pol-1",
	projectId: "proj-1",
	enabled: true,
	minReplicas: 1,
	maxReplicas: 5,
	cpuThresholdPercent: 70,
	memoryThresholdPercent: 85,
	cooldownSeconds: 120,
	createdAt: "",
	updatedAt: "",
};

// Mock state variables
let mockRunImpl: ((cmd: string, args: string[]) => Promise<string>) | null = null;
let mockTryRunImpl: ((cmd: string, args: string[]) => Promise<string>) | null = null;
let mockReadFileContent: string | null = null;
let mockWriteFilePath: string | null = null;
let mockWriteContent: string | null = null;
let mockRedisData: Record<string, string> = {};
let mockGetScalingPolicyResult: ((id: string) => any) | null = null;
let mockListEnvVarsResult: any[] = [];

beforeEach(() => {
	mockRunImpl = null;
	mockTryRunImpl = null;
	mockReadFileContent = null;
	mockWriteFilePath = null;
	mockWriteContent = null;
	mockRedisData = {};
	mockGetScalingPolicyResult = null;
	mockListEnvVarsResult = [];
});

afterAll(() => {
	mockRunImpl = null;
	mockTryRunImpl = null;
	mockReadFileContent = null;
	mockWriteFilePath = null;
	mockWriteContent = null;
	mockRedisData = {};
	mockGetScalingPolicyResult = null;
	mockListEnvVarsResult = [];
});

// Mock docker-utils
const fileUrl = (path: string) => new URL(path, import.meta.url).toString();
mock.module(fileUrl("../docker-utils"), () => ({
	run: mock((cmd: string, args: string[]) => {
		if (mockRunImpl) return mockRunImpl(cmd, args);
		return Promise.resolve("");
	}),
	tryRun: mock((cmd: string, args: string[]) => {
		if (mockTryRunImpl) return mockTryRunImpl(cmd, args);
		return Promise.resolve("");
	}),
}));

// Mock fs
mock.module("node:fs/promises", () => {
	const fs = require("node:fs");
	const pathMod = require("node:path");
	const base = { ...fs.promises };
	return {
		...base,
		rm: mock(async (path: string, opts?: any) => {
			if (fs.existsSync(path)) fs.rmSync(path, opts || {});
		}),
		readFile: mock(async (path: string, options?: any) => {
			if (mockReadFileContent !== null) {
				return mockReadFileContent;
			}
			if (fs.existsSync(path)) {
				return fs.readFileSync(path, options || "utf8");
			}
			throw new Error(`ENOENT: no such file or directory, open '${path}'`);
		}),
		writeFile: mock(async (path: string, content: string, options?: any) => {
			mockWriteFilePath = path;
			mockWriteContent = content;
			const dir = pathMod.dirname(path);
			if (fs.existsSync(dir)) {
				fs.writeFileSync(path, content, options || "utf8");
			}
		}),
	};
});

// Mock redis
mock.module("ioredis", () => ({
	default: class FakeRedis {
		hgetall = mock(async () => mockRedisData);
		hset = mock(async (_key: string, data: Record<string, string>) => {
			mockRedisData = { ...mockRedisData, ...data };
		});
		get = mock(async (key: string) => mockRedisData[key] ?? null);
		set = mock(async (key: string, value: string) => {
			mockRedisData[key] = value;
		});
		quit = mock(async () => {});
	},
}));

// Mock db/repo
let mockScaleJobs: any[] = [];
mock.module(fileUrl("../../db/repo"), () => ({
	getProjectById: mock(() => Promise.resolve({ id: "proj-1", name: "proj-1", cpuLimit: 0.5, memoryLimitMb: 512 })),
	listDeployments: mock(() => Promise.resolve([])),
	getScalingPolicy: mock((id: string) =>
		mockGetScalingPolicyResult ? Promise.resolve(mockGetScalingPolicyResult(id)) : Promise.resolve(null),
	),
	getServerById: mock(async (id: string) => {
		if (id === "server-1") return { id, mode: "agent", lastHeartbeat: new Date().toISOString() };
		if (id === "server-2") return { id, mode: "agent", lastHeartbeat: new Date(Date.now() - 600_000).toISOString() };
		return null;
	}),
	createAgentJob: mock(async (input: any) => {
		mockScaleJobs.push(input);
		return "job-1";
	}),
	upsertRoute: mock(async () => ({})),
	updateServerStatus: mock(() => Promise.resolve()),
	createAgentRegistrationToken: mock(() => Promise.resolve({ token: "dqr_test", expiresAt: new Date().toISOString() })),
	getPlatformSettings: mock(() => Promise.resolve({ ingressServerId: null })),
	listServers: mock(() => Promise.resolve([])),
	listProjects: mock(() => Promise.resolve([])),
	ensureLocalServer: mock(() => Promise.resolve()),
	updateDeploymentStatus: mock(() => Promise.resolve()),
	listEnvironmentVariablesForDeploy: mock(() => Promise.resolve(mockListEnvVarsResult)),
	resolveDeploymentEnvironmentId: mock(() => Promise.resolve("env-prod-1")),
	listDomains: mock(() => Promise.resolve([])),
	updateDomainValidation: mock(() => Promise.resolve()),
	getDomainSecrets: mock(() => Promise.resolve({ certificate: null, certificateKey: null, basicAuthPassword: null })),
	getLogs: mock(() => Promise.resolve([])),
}));

mock.module(fileUrl("../../utils/config"), () => ({
	config: {
		redisUrl: "redis://localhost:6379",
		caddyRoutesDir: "/tmp/dequel-test-routes",
		caddyBaseDomain: "localhost",
		appInternalPort: 3000,
		dockerNetwork: "dequel_net",
		envEncryptionKey: "dev-env-key-change-me",
		workspaceRoot: "./workspace",
	},
}));

mock.module(fileUrl("../../utils/docker-bin"), () => ({ dockerBin: "/usr/bin/docker" }));

const { scalingEngine } = await import("../engine");

// --- Tests ---

describe("parseMemToMb", () => {
	it("converts GiB to MB", () => {
		expect((scalingEngine as any).parseMemToMb("2GiB")).toBe(2048);
	});

	it("converts MiB directly", () => {
		expect((scalingEngine as any).parseMemToMb("512MiB")).toBe(512);
	});

	it("converts KiB to MB", () => {
		expect((scalingEngine as any).parseMemToMb("1024KiB")).toBe(1);
	});

	it("returns 0 for unrecognized format", () => {
		expect((scalingEngine as any).parseMemToMb("")).toBe(0);
		expect((scalingEngine as any).parseMemToMb("abc")).toBe(0);
	});

	it("handles MB format", () => {
		expect((scalingEngine as any).parseMemToMb("256MB")).toBe(256);
	});
});

describe("getCurrentReplicas", () => {
	it("returns 1 when no route file exists", async () => {
		mockReadFileContent = null;
		const result = await (scalingEngine as any).getCurrentReplicas("proj-1");
		expect(result).toBe(1);
	});

	it("returns 1 when no reverse_proxy in file", async () => {
		mockReadFileContent = "proj-1.localhost:80 {\n  log\n}\n";
		const result = await (scalingEngine as any).getCurrentReplicas("proj-1");
		expect(result).toBe(1);
	});

	it("counts unique containers in reverse_proxy targets", async () => {
		mockReadFileContent = "proj-1.localhost:80 {\n  reverse_proxy deploy-dep-1:3000 deploy-dep-1-replica-2:3000\n}\n";
		const result = await (scalingEngine as any).getCurrentReplicas("proj-1");
		expect(result).toBe(2);
	});

	it("ignores port suffixes when counting containers", async () => {
		mockReadFileContent = "proj-1.localhost:80 {\n  reverse_proxy a:80 b:80 c:80\n}\n";
		const result = await (scalingEngine as any).getCurrentReplicas("proj-1");
		expect(result).toBe(3);
	});

	it("counts only the primary site block when custom-domain blocks exist", async () => {
		mockReadFileContent = [
			"verify-app.custom-domain.com {",
			"  reverse_proxy some-other-container:3000",
			"}",
			"proj-1.localhost:80 {",
			"  reverse_proxy deploy-dep-1:3000 deploy-dep-1-replica-2:3000",
			"}",
		].join("\n");
		const result = await (scalingEngine as any).getCurrentReplicas("proj-1");
		expect(result).toBe(2);
	});

	it("falls back to whole-file counting when no primary block matches", async () => {
		mockReadFileContent = "other.localhost:80 {\n  reverse_proxy a:3000\n}\n";
		const result = await (scalingEngine as any).getCurrentReplicas("proj-1");
		expect(result).toBe(1);
	});
});

describe("evaluate", () => {
	beforeEach(() => {
		mockGetScalingPolicyResult = () => TEST_POLICY;
		mockListEnvVarsResult = [];
		mockReadFileContent = null;
		mockRunImpl = null;
		mockTryRunImpl = null;
	});

	it("returns early when deployment has no projectId", async () => {
		await (scalingEngine as any).evaluate({ id: "dep-1", projectId: null, containerName: null });
	});

	it("returns early when no scaling policy", async () => {
		mockGetScalingPolicyResult = null;
		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
	});

	it("returns early when policy is disabled", async () => {
		mockGetScalingPolicyResult = () => ({ ...TEST_POLICY, enabled: false });
		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
	});

	it("returns early when container stats fail", async () => {
		mockRunImpl = async () => "not-json";
		const result = await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
		expect(result).toBeUndefined();
	});

	it("sets highCpuSince on first high CPU reading", async () => {
		mockRunImpl = async () => '{"CPUPerc":"85%","MemUsage":"128MiB / 512MiB"}';
		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
		expect(mockRedisData.highCpuSince).toBeTruthy();
	});

	it("does not scale up if highCpuSince is not old enough", async () => {
		mockRedisData = { highCpuSince: String(Date.now() - 5000), lastScaleUp: "0" };
		mockRunImpl = async () => '{"CPUPerc":"85%","MemUsage":"128MiB / 512MiB"}';
		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
		expect(mockWriteFilePath).toBeNull();
	});

	it("scales up when CPU exceeds threshold past cooldown", async () => {
		mockGetScalingPolicyResult = () => ({ ...TEST_POLICY, cooldownSeconds: 0 });
		mockRedisData = { highCpuSince: String(Date.now() - 10000), lastScaleUp: "0" };
		mockReadFileContent = "proj-1.localhost:80 {\n  reverse_proxy deploy-dep-1:3000\n}\n";

		mockRunImpl = async (_cmd: string, args: string[]) => {
			if (args.some((a) => a.includes("stats"))) return '{"CPUPerc":"85%","MemUsage":"128MiB / 512MiB"}';
			if (args.some((a) => a.includes("Image"))) return "my-app:latest";
			if (args.some((a) => a.includes("Env"))) return '["PORT=3000"]';
			if (args.some((a) => a.includes("Mounts"))) return "[]";
			if (args[0] === "run") return "new-container-id";
			if (args[0] === "ps") return "caddy-abc123\n";
			if (args.some((a) => a.includes("reload"))) return "";
			return "";
		};

		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);

		expect(mockWriteFilePath).toBeTruthy();
		expect(mockWriteContent).toContain("deploy-dep-1-replica-2");
	});

	it("does not scale up when already at max replicas", async () => {
		mockGetScalingPolicyResult = () => ({ ...TEST_POLICY, maxReplicas: 2, cooldownSeconds: 0 });
		mockRedisData = { highCpuSince: String(Date.now() - 10000), lastScaleUp: "0" };
		mockReadFileContent = "proj-1.localhost:80 {\n  reverse_proxy deploy-dep-1:3000 deploy-dep-1-replica-2:3000\n}\n";
		mockRunImpl = async () => '{"CPUPerc":"85%","MemUsage":"128MiB / 512MiB"}';

		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
		expect(mockWriteFilePath).toBeNull();
	});

	it("does not advance lastScaleUp when already at max replicas", async () => {
		mockGetScalingPolicyResult = () => ({ ...TEST_POLICY, maxReplicas: 2, cooldownSeconds: 0 });
		const lastScaleUpBefore = String(Date.now() - 60_000);
		mockRedisData = { highCpuSince: String(Date.now() - 10000), lastScaleUp: lastScaleUpBefore };
		mockReadFileContent = "proj-1.localhost:80 {\n  reverse_proxy deploy-dep-1:3000 deploy-dep-1-replica-2:3000\n}\n";
		mockRunImpl = async () => '{"CPUPerc":"85%","MemUsage":"128MiB / 512MiB"}';

		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
		expect(mockRedisData.lastScaleUp).toBe(lastScaleUpBefore);
		expect(mockRedisData.highCpuSince).toBeFalsy();
	});

	it("keeps accruing the low-CPU timer between threshold and 30%", async () => {
		mockGetScalingPolicyResult = () => ({ ...TEST_POLICY, cpuThresholdPercent: 1, cooldownSeconds: 0 });
		const lowCpuSinceBefore = String(Date.now() - 240_000);
		mockRedisData = { lowCpuSince: lowCpuSinceBefore, highCpuSince: "0", lastScaleUp: "0" };
		mockRunImpl = async () => '{"CPUPerc":"22%","MemUsage":"64MiB / 512MiB"}';

		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
		expect(mockRedisData.lowCpuSince).toBe(lowCpuSinceBefore);
	});

	it("scales down in the overlap zone (threshold < cpu < 30) once idle for 5 min", async () => {
		mockGetScalingPolicyResult = () => ({ ...TEST_POLICY, cpuThresholdPercent: 1, cooldownSeconds: 0, minReplicas: 1 });
		mockRedisData = { lowCpuSince: String(Date.now() - 310_000), lastScaleDown: "0" };
		mockReadFileContent = "proj-1.localhost:80 {\n  reverse_proxy deploy-dep-1:3000 deploy-dep-1-replica-2:3000\n}\n";
		mockTryRunImpl = async () => "";
		mockRunImpl = async (_cmd: string, args: string[]) => {
			if (args.includes("stats")) return '{"CPUPerc":"22%","MemUsage":"64MiB / 512MiB"}';
			if (args[0] === "stop") return "";
			if (args[0] === "rm") return "";
			if (args[0] === "ps") return "caddy-abc123\n";
			if (args.includes("reload")) return "";
			return "";
		};

		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
		expect(mockWriteFilePath).toBeTruthy();
		expect(mockWriteContent).not.toContain("replica-2");
	});

	it("does not scale down when CPU is moderate", async () => {
		mockRunImpl = async () => '{"CPUPerc":"50%","MemUsage":"128MiB / 512MiB"}';
		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
		expect(mockWriteFilePath).toBeNull();
	});

	it("scales down when CPU stays low for 5 min", async () => {
		mockGetScalingPolicyResult = () => ({ ...TEST_POLICY, minReplicas: 1, cooldownSeconds: 0 });
		mockRedisData = { lowCpuSince: String(Date.now() - 310_000), lastScaleDown: "0" };
		mockReadFileContent = "proj-1.localhost:80 {\n  reverse_proxy deploy-dep-1:3000 deploy-dep-1-replica-2:3000\n}\n";
		mockTryRunImpl = async () => "";

		let _callCount = 0;
		mockRunImpl = async (_cmd: string, args: string[]) => {
			_callCount++;
			if (args.includes("stats")) return '{"CPUPerc":"5%","MemUsage":"64MiB / 512MiB"}';
			if (args[0] === "stop") return "";
			if (args[0] === "rm") return "";
			if (args[0] === "ps") return "caddy-abc123\n";
			if (args.includes("reload")) return "";
			return "";
		};

		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);

		expect(mockWriteContent).toContain("deploy-dep-1");
		expect(mockWriteContent).not.toContain("replica-2");
	});

	it("does not scale down below minReplicas", async () => {
		mockGetScalingPolicyResult = () => ({ ...TEST_POLICY, minReplicas: 2, cooldownSeconds: 0 });
		mockRedisData = { lowCpuSince: String(Date.now() - 310_000), lastScaleDown: "0" };
		mockReadFileContent = "proj-1.localhost:80 {\n  reverse_proxy deploy-dep-1:3000 deploy-dep-1-replica-2:3000\n}\n";
		mockRunImpl = async () => '{"CPUPerc":"5%","MemUsage":"64MiB / 512MiB"}';

		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
		expect(mockWriteFilePath).toBeNull();
	});

	it("scales down at idle even when cpuThresholdPercent is 0", async () => {
		mockGetScalingPolicyResult = () => ({
			...TEST_POLICY,
			cpuThresholdPercent: 0,
			minReplicas: 1,
			cooldownSeconds: 0,
		});
		mockRedisData = { lowCpuSince: String(Date.now() - 310_000), lastScaleDown: "0" };
		mockReadFileContent = "proj-1.localhost:80 {\n  reverse_proxy deploy-dep-1:3000 deploy-dep-1-replica-2:3000\n}\n";
		mockTryRunImpl = async () => "";
		mockRunImpl = async (_cmd: string, args: string[]) => {
			if (args.includes("stats")) return '{"CPUPerc":"0%","MemUsage":"64MiB / 512MiB"}';
			if (args[0] === "stop") return "";
			if (args[0] === "rm") return "";
			if (args[0] === "ps") return "caddy-abc123\n";
			if (args.includes("reload")) return "";
			return "";
		};

		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
		expect(mockWriteFilePath).toBeTruthy();
		expect(mockWriteContent).toContain("deploy-dep-1");
		expect(mockWriteContent).not.toContain("replica-2");
	});

	it("scales up on any observed CPU when cpuThresholdPercent is 0", async () => {
		mockGetScalingPolicyResult = () => ({ ...TEST_POLICY, cpuThresholdPercent: 0, cooldownSeconds: 0 });
		mockRedisData = { highCpuSince: String(Date.now() - 10_000), lastScaleUp: "0" };
		mockReadFileContent = "proj-1.localhost:80 {\n  reverse_proxy deploy-dep-1:3000\n}\n";

		mockRunImpl = async (_cmd: string, args: string[]) => {
			if (args.some((a) => a.includes("stats"))) return '{"CPUPerc":"1%","MemUsage":"128MiB / 512MiB"}';
			if (args.some((a) => a.includes("Image"))) return "my-app:latest";
			if (args.some((a) => a.includes("Env"))) return '["PORT=3000"]';
			if (args.some((a) => a.includes("Mounts"))) return "[]";
			if (args[0] === "run") return "new-container-id";
			if (args[0] === "ps") return "caddy-abc123\n";
			if (args.some((a) => a.includes("reload"))) return "";
			return "";
		};

		await (scalingEngine as any).evaluate(TEST_DEPLOYMENT);
		expect(mockWriteFilePath).toBeTruthy();
		expect(mockWriteContent).toContain("deploy-dep-1-replica-2");
	});

	it("skips evaluation when the agent server is offline", async () => {
		mockGetScalingPolicyResult = () => ({ ...TEST_POLICY, cooldownSeconds: 0 });
		mockRedisData = { highCpuSince: String(Date.now() - 10_000), lastScaleUp: "0" };
		mockScaleJobs = [];
		await (scalingEngine as any).evaluate({ ...TEST_DEPLOYMENT, serverId: "server-2" });
		expect(mockScaleJobs.length).toBe(0);
	});

	it("scales up through a scale job on an online agent server", async () => {
		mockGetScalingPolicyResult = () => ({ ...TEST_POLICY, cooldownSeconds: 0 });
		mockRedisData = {
			highCpuSince: String(Date.now() - 10_000),
			lastScaleUp: "0",
			"dequel:agent-stats:server-1": JSON.stringify({
				updatedAt: new Date().toISOString(),
				containers: [{ containerName: "deploy-dep-1", cpuPercent: 90, memoryMb: 200 }],
			}),
		};
		mockScaleJobs = [];
		await (scalingEngine as any).evaluate({ ...TEST_DEPLOYMENT, serverId: "server-1" });
		expect(mockScaleJobs.length).toBe(2);
		expect(mockScaleJobs[0].type).toBe("scale");
		expect(mockScaleJobs[0].payload.action).toBe("up");
		expect(mockScaleJobs[0].payload.replicas).toBe(2);
		expect(mockScaleJobs[0].serverId).toBe("server-1");
		expect(mockScaleJobs[1].type).toBe("reload_routes");
		expect(mockScaleJobs[1].payload.action).toBe("add");
	});

	it("counts agent replicas from cached stats", async () => {
		mockRedisData = {
			"dequel:agent-stats:server-1": JSON.stringify({
				updatedAt: new Date().toISOString(),
				containers: [
					{ containerName: "deploy-dep-1", cpuPercent: 40, memoryMb: 100, deploymentId: "dep-1", replica: false },
					{
						containerName: "deploy-dep-1-replica-2",
						cpuPercent: 41,
						memoryMb: 110,
						deploymentId: "dep-1",
						replica: true,
					},
					{ containerName: "other-app", cpuPercent: 10, memoryMb: 10, deploymentId: "other", replica: false },
				],
			}),
		};
		const count = await (scalingEngine as any).getCurrentReplicas(
			"proj-1",
			{ server: { id: "server-1" }, mode: "agent" },
			TEST_DEPLOYMENT,
		);
		expect(count).toBe(2);
	});
});
