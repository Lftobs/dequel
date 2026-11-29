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

describe("build controls validation", () => {
	test("accepts a build args map and round-trips empty values", () => {
		const result = validateProjectConfig({ buildArgs: { NODE_ENV: "production", EMPTY_ARG: "" } });
		expect(result.error).toBeUndefined();
		expect(result.buildArgs).toEqual({ NODE_ENV: "production", EMPTY_ARG: "" });
		expect(result.buildArgs?.EMPTY_ARG).toBe("");
	});

	test("rejects build args that are not an object", () => {
		expect(validateProjectConfig({ buildArgs: ["A=1"] }).error).toContain("buildArgs must be an object");
		expect(validateProjectConfig({ buildArgs: "A=1" }).error).toContain("buildArgs must be an object");
	});

	test("enforces the build arg key syntax", () => {
		expect(validateProjectConfig({ buildArgs: { "1BAD": "x" } }).error).toContain("buildArgs key");
		expect(validateProjectConfig({ buildArgs: { "MY-ARG": "x" } }).error).toContain("buildArgs key");
		expect(validateProjectConfig({ buildArgs: { "MY ARG": "x" } }).error).toContain("buildArgs key");
		expect(validateProjectConfig({ buildArgs: { _PRIVATE: "x", A1: "y" } }).error).toBeUndefined();
	});

	test("enforces the build arg value length cap", () => {
		expect(validateProjectConfig({ buildArgs: { LONG: "x".repeat(4097) } }).error).toContain(
			"buildArgs values must be at most 4096 characters",
		);
		expect(validateProjectConfig({ buildArgs: { LONG: "x".repeat(4096) } }).error).toBeUndefined();
		expect(validateProjectConfig({ buildArgs: { NUM: 42 } }).error).toBeUndefined();
		expect(validateProjectConfig({ buildArgs: { NUM: 42 } }).buildArgs).toEqual({ NUM: "42" });
		expect(validateProjectConfig({ buildArgs: { OBJ: { nested: true } } }).error).toContain(
			"buildArgs value for OBJ must be a string",
		);
	});

	test("caps build args at 50 entries", () => {
		const many: Record<string, string> = {};
		for (let index = 0; index < 51; index++) many[`ARG_${index}`] = "1";
		expect(validateProjectConfig({ buildArgs: many }).error).toContain("buildArgs accepts at most 50 entries");
		delete many.ARG_50;
		expect(validateProjectConfig({ buildArgs: many }).error).toBeUndefined();
	});

	test("accepts both cache policies and rejects others", () => {
		expect(validateProjectConfig({ buildCachePolicy: "default" }).buildCachePolicy).toBe("default");
		expect(validateProjectConfig({ buildCachePolicy: "no-cache" }).buildCachePolicy).toBe("no-cache");
		expect(validateProjectConfig({ buildCachePolicy: "always" }).error).toContain(
			"buildCachePolicy must be default or no-cache",
		);
	});

	test("accepts host:ip entries with IPv4, IPv6, and host-gateway", () => {
		const result = validateProjectConfig({
			addHosts: [
				"api.local:10.0.0.5",
				"db.internal:192.168.1.10",
				"v6.host:2001:db8::1",
				"br.host:[::1]",
				"host.docker.internal:host-gateway",
			],
		});
		expect(result.error).toBeUndefined();
		expect(result.addHosts).toEqual([
			"api.local:10.0.0.5",
			"db.internal:192.168.1.10",
			"v6.host:2001:db8::1",
			"br.host:[::1]",
			"host.docker.internal:host-gateway",
		]);
	});

	test("rejects malformed host entries", () => {
		expect(validateProjectConfig({ addHosts: "db:1.2.3.4" }).error).toContain("addHosts must be an array");
		expect(validateProjectConfig({ addHosts: ["no-colon"] }).error).toContain("must be formatted as host:ip");
		expect(validateProjectConfig({ addHosts: [":10.0.0.1"] }).error).toContain("must be formatted as host:ip");
		expect(validateProjectConfig({ addHosts: ["bad_host:10.0.0.1"] }).error).toContain("has an invalid hostname");
		expect(validateProjectConfig({ addHosts: ["db:999.1.1.1"] }).error).toContain(
			"must map to an IPv4 or IPv6 address",
		);
		expect(validateProjectConfig({ addHosts: ["db:not-an-ip"] }).error).toContain(
			"must map to an IPv4 or IPv6 address",
		);
		expect(validateProjectConfig({ addHosts: ["db:2001:zz8::1"] }).error).toContain(
			"must map to an IPv4 or IPv6 address",
		);
	});

	test("dedupes add hosts case-insensitively across bracket forms", () => {
		const result = validateProjectConfig({ addHosts: ["DB:10.0.0.1", "db:10.0.0.1", "db:[::1]", "DB:2001:db8::1"] });
		expect(result.error).toBeUndefined();
		expect(result.addHosts).toEqual(["DB:10.0.0.1", "db:[::1]", "DB:2001:db8::1"]);
	});

	test("caps add hosts at 10 entries", () => {
		const many = Array.from({ length: 11 }, (_, index) => `host-${index}:10.0.0.${index}`);
		expect(validateProjectConfig({ addHosts: many }).error).toContain("addHosts accepts at most 10 entries");
		expect(validateProjectConfig({ addHosts: many.slice(0, 10) }).error).toBeUndefined();
	});

	test("rejects the volume mount flag with a platform reason", () => {
		expect(validateProjectConfig({ customRunOptions: ["-v", "/host:/container"] }).error).toContain(
			"customRunOptions flag -v is not allowed",
		);
		expect(validateProjectConfig({ customRunOptions: ["--mount", "type=bind,src=/,dst=/"] }).error).toContain(
			"customRunOptions flag --mount is not allowed",
		);
	});

	test("rejects network, restart, naming, and privilege overrides", () => {
		expect(validateProjectConfig({ customRunOptions: ["--network", "host"] }).error).toContain(
			"customRunOptions flag --network is not allowed",
		);
		expect(validateProjectConfig({ customRunOptions: ["--net", "host"] }).error).toContain(
			"customRunOptions flag --net is not allowed",
		);
		expect(validateProjectConfig({ customRunOptions: ["-p", "8080:80"] }).error).toContain(
			"customRunOptions flag -p is not allowed",
		);
		expect(validateProjectConfig({ customRunOptions: ["--restart", "always"] }).error).toContain(
			"customRunOptions flag --restart is not allowed",
		);
		expect(validateProjectConfig({ customRunOptions: ["--name", "mine"] }).error).toContain(
			"customRunOptions flag --name is not allowed",
		);
		expect(validateProjectConfig({ customRunOptions: ["--hostname", "mine"] }).error).toContain(
			"customRunOptions flag --hostname is not allowed",
		);
		expect(validateProjectConfig({ customRunOptions: ["--pid", "host"] }).error).toContain(
			"customRunOptions flag --pid is not allowed",
		);
		expect(validateProjectConfig({ customRunOptions: ["--ipc", "host"] }).error).toContain(
			"customRunOptions flag --ipc is not allowed",
		);
		expect(validateProjectConfig({ customRunOptions: ["-u", "0:0"] }).error).toContain(
			"customRunOptions flag -u is not allowed",
		);
		expect(validateProjectConfig({ customRunOptions: ["--user", "root"] }).error).toContain(
			"customRunOptions flag --user is not allowed",
		);
		expect(validateProjectConfig({ customRunOptions: ["--privileged"] }).error).toContain(
			"customRunOptions flag --privileged is not allowed",
		);
	});

	test("allows known-safe resource, label, env-file, ulimit, shm-size, and workdir flags", () => {
		const result = validateProjectConfig({
			customRunOptions: [
				"--memory",
				"512m",
				"--cpus",
				"1.5",
				"--label",
				"team=platform",
				"--env-file",
				"/run/secrets/env",
				"--ulimit",
				"nofile=65535",
				"--shm-size",
				"1g",
				"--workdir",
				"/srv",
				"--memory-swap=1g",
				"-w",
				"/app",
			],
		});
		expect(result.error).toBeUndefined();
		expect(result.customRunOptions).toEqual([
			"--memory",
			"512m",
			"--cpus",
			"1.5",
			"--label",
			"team=platform",
			"--env-file",
			"/run/secrets/env",
			"--ulimit",
			"nofile=65535",
			"--shm-size",
			"1g",
			"--workdir",
			"/srv",
			"--memory-swap=1g",
			"-w",
			"/app",
		]);
	});

	test("rejects unknown flags with the flag named", () => {
		expect(validateProjectConfig({ customRunOptions: ["--frobnicate", "on"] }).error).toContain(
			"customRunOptions flag --frobnicate is not supported",
		);
		expect(validateProjectConfig({ customRunOptions: ["-z"] }).error).toContain(
			"customRunOptions flag -z is not supported",
		);
		expect(validateProjectConfig({ customRunOptions: ["--device", "/dev/sda"] }).error).toContain(
			"customRunOptions flag --device is not supported",
		);
		expect(validateProjectConfig({ customRunOptions: ["--cap-add", "SYS_ADMIN"] }).error).toContain(
			"customRunOptions flag --cap-add is not supported",
		);
	});

	test("rejects unknown flags in equals form by flag name", () => {
		expect(validateProjectConfig({ customRunOptions: ["--frobnicate=on"] }).error).toContain(
			"customRunOptions flag --frobnicate is not supported",
		);
		expect(validateProjectConfig({ customRunOptions: ["--memory=512m"] }).error).toBeUndefined();
	});

	test("accepts bare values, trims whitespace, drops empties, and caps at 20", () => {
		const result = validateProjectConfig({ customRunOptions: [" 512m ", "", "  ", "-l", "a=b"] });
		expect(result.error).toBeUndefined();
		expect(result.customRunOptions).toEqual(["512m", "-l", "a=b"]);
		const many = Array.from({ length: 21 }, (_, index) => `arg-${index}`);
		expect(validateProjectConfig({ customRunOptions: many }).error).toContain(
			"customRunOptions accepts at most 20 entries",
		);
		expect(validateProjectConfig({ customRunOptions: many.slice(0, 20) }).error).toBeUndefined();
	});

	test("round-trips a full build controls payload on a partial update", () => {
		const result = validateProjectConfig(
			{
				buildArgs: { NODE_ENV: "production", VERSION: "1.2.3" },
				buildCachePolicy: "no-cache",
				addHosts: ["db:10.0.0.1"],
				customRunOptions: ["--memory", "256m"],
			},
			{ partial: true },
		);
		expect(result.error).toBeUndefined();
		expect(result.buildArgs).toEqual({ NODE_ENV: "production", VERSION: "1.2.3" });
		expect(result.buildCachePolicy).toBe("no-cache");
		expect(result.addHosts).toEqual(["db:10.0.0.1"]);
		expect(result.customRunOptions).toEqual(["--memory", "256m"]);
	});
});
