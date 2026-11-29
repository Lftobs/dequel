import { describe, expect, test } from "bun:test";
import { buildContainerRunArgs, evaluateInstanceState } from "../runtime";

describe("evaluateInstanceState", () => {
	test("retries when container does not exist yet", () => {
		const verdict = evaluateInstanceState({ exists: false, status: null });
		expect(verdict.action).toBe("retry");
	});

	test("returns when running", () => {
		const verdict = evaluateInstanceState({ exists: true, status: "running" });
		expect(verdict.action).toBe("return");
	});

	test("fatal with logs when exited during initial wait", () => {
		const verdict = evaluateInstanceState({ exists: true, status: "exited", logs: "Error: MODULE_NOT_FOUND" });
		expect(verdict.action).toBe("fatal");
		if (verdict.action === "fatal") expect(verdict.error.message).toContain("MODULE_NOT_FOUND");
	});

	test("fatal with trimmed logs and placeholder when exited without output", () => {
		const verdict = evaluateInstanceState({ exists: true, status: "exited", logs: "\n\n" });
		expect(verdict.action).toBe("fatal");
		if (verdict.action === "fatal") expect(verdict.error.message).toContain("*No logs produced*");
	});

	test("fatal wording differs for stability-phase crash", () => {
		const verdict = evaluateInstanceState({ exists: true, status: "exited", logs: "boom" }, "stability");
		expect(verdict.action).toBe("fatal");
		if (verdict.action === "fatal") expect(verdict.error.message).toContain("crashed shortly after starting");
	});

	test("retries with note while still initializing", () => {
		const verdict = evaluateInstanceState({ exists: true, status: "created" });
		expect(verdict.action).toBe("retry");
		if (verdict.action === "retry") expect(verdict.note).toContain("initializing");
	});

	test("retries on unknown states like restarting", () => {
		const verdict = evaluateInstanceState({ exists: true, status: "restarting" });
		expect(verdict.action).toBe("retry");
		expect(evaluateInstanceState({ exists: true, status: "running" }, "restart").action).toBe("return");
	});
});

describe("buildContainerRunArgs", () => {
	test("places platform flags first and the image last", () => {
		const args = buildContainerRunArgs({ containerName: "web-abc12345", imageTag: "web:latest", appPort: 3000 });
		expect(args.slice(0, 8)).toEqual([
			"run",
			"-d",
			"--name",
			"web-abc12345",
			"--network",
			"dequel_net",
			"-l",
			"com.dequel.managed=true",
		]);
		expect(args[8]).toBe("-e");
		expect(args[9]).toBe("PORT=3000");
		expect(args.at(-1)).toBe("web:latest");
	});

	test("appends custom run options after platform flags and before the image", () => {
		const args = buildContainerRunArgs({
			containerName: "web-abc12345",
			imageTag: "web:latest",
			appPort: 3000,
			envVars: { API_KEY: "secret" },
			volumes: [{ volumeName: "vol-abc123", mountPath: "/app/data" }],
			customRunOptions: ["--memory", "512m", "--label", "team=platform"],
		});
		const memoryIndex = args.indexOf("--memory");
		expect(memoryIndex).toBeGreaterThan(-1);
		expect(args.indexOf("512m")).toBe(memoryIndex + 1);
		expect(args.indexOf("vol-abc123:/app/data")).toBeLessThan(memoryIndex);
		expect(args.indexOf("API_KEY=secret")).toBeLessThan(memoryIndex);
		expect(args.indexOf("--memory")).toBeLessThan(args.length - 1);
		expect(args.indexOf("team=platform")).toBeLessThan(args.length - 1);
		expect(args.at(-1)).toBe("web:latest");
	});

	test("keeps platform limits ahead of custom options so the base command stays intact", () => {
		const args = buildContainerRunArgs({
			containerName: "web-abc12345",
			imageTag: "web:latest",
			appPort: 3000,
			cpuLimit: 1.5,
			memoryLimitMb: 1024,
			customRunOptions: ["--shm-size", "1g"],
		});
		expect(args.join(" ")).toContain("--cpus 1.5");
		expect(args.join(" ")).toContain("--memory 1024m");
		expect(args.indexOf("--cpus")).toBeLessThan(args.indexOf("--shm-size"));
		expect(args.indexOf("--shm-size")).toBeGreaterThan(args.indexOf("1024m"));
		expect(args.at(-1)).toBe("web:latest");
	});

	test("stays byte-identical without custom options", () => {
		expect(buildContainerRunArgs({ containerName: "web-abc12345", imageTag: "web:latest", appPort: 3000 })).toEqual([
			"run",
			"-d",
			"--name",
			"web-abc12345",
			"--network",
			"dequel_net",
			"-l",
			"com.dequel.managed=true",
			"-e",
			"PORT=3000",
			"web:latest",
		]);
		expect(
			buildContainerRunArgs({
				containerName: "web-abc12345",
				imageTag: "web:latest",
				appPort: 3000,
				customRunOptions: [],
			}).at(-1),
		).toBe("web:latest");
	});
});
