import { describe, expect, test } from "bun:test";
import { normalizeTags, validateHealthCheck, validateProjectConfig } from "../project-config";

describe("normalizeTags", () => {
	test("lowercases, trims, de-duplicates, and filters invalid tags", () => {
		expect(normalizeTags(["Prod", "prod", " api ", "", "bad tag!", "-leading", "ok.tag_1"])).toEqual([
			"prod",
			"api",
			"ok.tag_1",
		]);
	});

	test("caps the number of tags and ignores non-arrays", () => {
		const many = Array.from({ length: 30 }, (_, index) => `tag-${index}`);
		expect(normalizeTags(many)).toHaveLength(20);
		expect(normalizeTags("prod")).toEqual([]);
	});
});

describe("validateHealthCheck", () => {
	test("accepts none and null", () => {
		expect(validateHealthCheck(null)).toEqual({});
		expect(validateHealthCheck({ type: "none" })).toEqual({ value: { type: "none" } });
	});

	test("normalizes http checks", () => {
		const result = validateHealthCheck({
			type: "http",
			path: "healthz",
			port: 8080,
			intervalSeconds: 15,
			timeoutSeconds: 5,
			startPeriodSeconds: 30,
			retries: 4,
		});
		expect(result.error).toBeUndefined();
		expect(result.value).toEqual({
			type: "http",
			path: "healthz",
			port: 8080,
			command: null,
			intervalSeconds: 15,
			timeoutSeconds: 5,
			startPeriodSeconds: 30,
			retries: 4,
		});
	});

	test("requires a command for command checks", () => {
		expect(validateHealthCheck({ type: "command" }).error).toContain("command is required");
	});

	test("rejects invalid ports and timings", () => {
		expect(validateHealthCheck({ type: "http", port: 70000 }).error).toContain("port");
		expect(validateHealthCheck({ type: "http", retries: 0 }).error).toContain("retries");
		expect(validateHealthCheck({ type: "http", intervalSeconds: 0 }).error).toContain("intervalSeconds");
	});
});

describe("validateProjectConfig", () => {
	test("accepts a default git project", () => {
		const result = validateProjectConfig({ name: "web" });
		expect(result.error).toBeUndefined();
		expect(result.tags).toBeUndefined();
	});

	test("requires an image for image sources", () => {
		expect(validateProjectConfig({ sourceType: "image" }).error).toContain("imageRef is required");
		expect(validateProjectConfig({ sourceType: "image", imageRef: "ghcr.io/acme/app:1" }).error).toBeUndefined();
	});

	test("rejects image sources with the dockerfile build method", () => {
		const result = validateProjectConfig({ sourceType: "image", imageRef: "nginx:1", buildType: "dockerfile" });
		expect(result.error).toContain("cannot use the dockerfile build method");
	});

	test("validates build type, provider, pull policy, restart policy, and numeric ranges", () => {
		expect(validateProjectConfig({ buildType: "nixpacks" }).error).toContain("buildType");
		expect(validateProjectConfig({ gitProvider: "sourcehut" }).error).toContain("gitProvider");
		expect(validateProjectConfig({ imagePullPolicy: "sometimes" }).error).toContain("imagePullPolicy");
		expect(validateProjectConfig({ restartPolicy: "sometimes" }).error).toContain("restartPolicy");
		expect(validateProjectConfig({ restartMaxRetries: 500 }).error).toContain("restartMaxRetries");
		expect(validateProjectConfig({ stopGracePeriodSeconds: -1 }).error).toContain("stopGracePeriodSeconds");
	});

	test("returns normalized health checks and tags", () => {
		const result = validateProjectConfig({
			healthCheck: { type: "http", path: "/ready" },
			tags: ["Prod", "prod"],
		});
		expect(result.error).toBeUndefined();
		expect(result.healthCheck?.type).toBe("http");
		expect(result.tags).toEqual(["prod"]);
	});

	test("allows partial updates without source requirements", () => {
		expect(validateProjectConfig({ tags: ["api"] }, { partial: true }).error).toBeUndefined();
	});
});

describe("git controls validation", () => {
	test("accepts shallow and full clone modes and rejects anything else", () => {
		expect(validateProjectConfig({ gitCloneMode: "shallow" }).error).toBeUndefined();
		expect(validateProjectConfig({ gitCloneMode: "full" }).error).toBeUndefined();
		expect(validateProjectConfig({ gitCloneMode: "deep" }).error).toContain("gitCloneMode must be shallow or full");
		expect(validateProjectConfig({ gitCloneMode: "deep" }, { partial: true }).error).toContain("gitCloneMode");
	});

	test("rejects non-boolean submodule and lfs flags", () => {
		expect(validateProjectConfig({ gitSubmodules: "yes" }).error).toContain("gitSubmodules must be a boolean");
		expect(validateProjectConfig({ gitLfs: 1 }).error).toContain("gitLfs must be a boolean");
		expect(validateProjectConfig({ gitSubmodules: true, gitLfs: true }).error).toBeUndefined();
	});

	test("rejects watch paths that are not an array", () => {
		expect(validateProjectConfig({ watchPaths: "src" }).error).toContain("watchPaths must be an array");
	});

	test("trims, lowercases, and dedupes watch paths", () => {
		const result = validateProjectConfig({ watchPaths: ["/Src/", " src ", "/SRC/", ""] });
		expect(result.error).toBeUndefined();
		expect(result.watchPaths).toEqual(["/src/", "src"]);
	});

	test("caps watch paths at 50 entries", () => {
		const many = Array.from({ length: 51 }, (_, index) => `path-${index}`);
		expect(validateProjectConfig({ watchPaths: many }).error).toContain("watchPaths accepts at most 50 entries");
		expect(validateProjectConfig({ watchPaths: many.slice(0, 50) }).error).toBeUndefined();
	});

	test("rejects watch path entries longer than 200 characters", () => {
		const long = `a/${"x".repeat(200)}`;
		expect(validateProjectConfig({ watchPaths: [long] }).error).toContain(
			"watchPaths entries must be at most 200 characters",
		);
		expect(validateProjectConfig({ watchPaths: [`a/${"x".repeat(150)}`] }).error).toBeUndefined();
	});

	test("round-trips a full git controls payload", () => {
		const result = validateProjectConfig(
			{ gitCloneMode: "full", gitSubmodules: true, gitLfs: true, watchPaths: ["/Apps/API"] },
			{ partial: true },
		);
		expect(result.error).toBeUndefined();
		expect(result.watchPaths).toEqual(["/apps/api"]);
	});
});
