import { describe, expect, test } from "bun:test";
import {
	buildComposeScopedOverrideYaml,
	coerceServiceEnv,
	parseComposeServiceEnv,
	splitEnvByScope,
} from "../compose-env";

describe("splitEnvByScope", () => {
	test("splits runtime and build rows", () => {
		const { runtime, build } = splitEnvByScope([
			{ key: "A", value: "1", scope: "runtime" },
			{ key: "B", value: "2", scope: "build" },
			{ key: "C", value: "3", scope: "both" },
			{ key: "D", value: "4" },
		]);
		expect(runtime).toEqual([
			["A", "1"],
			["C", "3"],
			["D", "4"],
		]);
		expect(build).toEqual([
			["B", "2"],
			["C", "3"],
			["D", "4"],
		]);
	});
});

describe("buildComposeScopedOverrideYaml", () => {
	test("returns empty string when no rows", () => {
		expect(buildComposeScopedOverrideYaml(["web"], ["web"], [])).toBe("");
	});

	test("returns empty string when no services", () => {
		expect(buildComposeScopedOverrideYaml([], ["web"], [{ key: "FOO", value: "bar" }])).toBe("");
	});

	test("injects runtime env vars into every service", () => {
		const yaml = buildComposeScopedOverrideYaml(
			["web", "worker"],
			[],
			[{ key: "FOO", value: "bar", scope: "runtime" }],
		);
		expect(yaml).toContain('  web:\n    environment:\n      FOO: "bar"\n');
		expect(yaml).toContain('  worker:\n    environment:\n      FOO: "bar"\n');
	});

	test("adds build args only to build-capable services", () => {
		const yaml = buildComposeScopedOverrideYaml(
			["web", "worker"],
			["web"],
			[{ key: "TOKEN", value: "t", scope: "build" }],
		);
		expect(yaml).toContain("  web:");
		expect(yaml).toContain('    build:\n      args:\n        TOKEN: "t"');
		expect(yaml).not.toContain("  worker:");
	});

	test("emits both sections on a build-capable service", () => {
		const yaml = buildComposeScopedOverrideYaml(
			["web"],
			["web"],
			[
				{ key: "RUN", value: "r", scope: "runtime" },
				{ key: "ARG", value: "a", scope: "build" },
			],
		);
		expect(yaml).toContain('    environment:\n      RUN: "r"');
		expect(yaml).toContain('    build:\n      args:\n        ARG: "a"');
	});

	test("skips build args on image-only services", () => {
		const yaml = buildComposeScopedOverrideYaml(["web"], [], [{ key: "TOKEN", value: "t", scope: "build" }]);
		expect(yaml).toBe("");
	});

	test("escapes literal dollar signs for compose interpolation", () => {
		const yaml = buildComposeScopedOverrideYaml(["web"], ["web"], [{ key: "TOKEN", value: "adm$GITHUB" }]);
		expect(yaml).toContain('TOKEN: "adm$$GITHUB"');
	});

	test("escapes doubled dollar signs in values", () => {
		const yaml = buildComposeScopedOverrideYaml(["web"], ["web"], [{ key: "PASS", value: "pa$$w0rd" }]);
		expect(yaml).toContain('PASS: "pa$$$$w0rd"');
	});
});

describe("buildComposeScopedOverrideYaml with per-service env", () => {
	test("service env wins over project env and appends service-only keys after project rows", () => {
		const yaml = buildComposeScopedOverrideYaml(
			["web"],
			[],
			[
				{ key: "SHARED", value: "project" },
				{ key: "PROJECT_ONLY", value: "p" },
			],
			{ web: { SHARED: "service", SERVICE_ONLY: "s" } },
		);
		expect(yaml).toBe(
			'services:\n  web:\n    environment:\n      SHARED: "service"\n      PROJECT_ONLY: "p"\n      SERVICE_ONLY: "s"\n',
		);
	});

	test("project env still reaches every service while service env stays scoped", () => {
		const yaml = buildComposeScopedOverrideYaml(["web", "worker"], [], [{ key: "GLOBAL", value: "g" }], {
			worker: { GLOBAL: "worker" },
		});
		expect(yaml).toContain('  web:\n    environment:\n      GLOBAL: "g"\n');
		expect(yaml).toContain('  worker:\n    environment:\n      GLOBAL: "worker"\n');
	});

	test("emits an override from service env alone", () => {
		const yaml = buildComposeScopedOverrideYaml(["web", "db"], [], [], { db: { PORT: "5432" } });
		expect(yaml).toBe('services:\n  db:\n    environment:\n      PORT: "5432"\n');
	});

	test("escapes dollar signs in service env values", () => {
		const yaml = buildComposeScopedOverrideYaml(["web"], [], [], { web: { TOKEN: "adm$CI" } });
		expect(yaml).toContain('TOKEN: "adm$$CI"');
	});

	test("service env for a service outside the deployment is ignored", () => {
		const yaml = buildComposeScopedOverrideYaml(["web"], [], [{ key: "A", value: "1" }], {
			other: { B: "2" },
		});
		expect(yaml).toBe('services:\n  web:\n    environment:\n      A: "1"\n');
	});

	test("default service env keeps the override byte-identical", () => {
		const rows = [
			{ key: "A", value: "1", scope: "runtime" },
			{ key: "B", value: "2", scope: "build" },
		];
		const withEmptyServiceEnv = buildComposeScopedOverrideYaml(["web"], ["web"], rows, {});
		const withoutServiceEnv = buildComposeScopedOverrideYaml(["web"], ["web"], rows);
		expect(withEmptyServiceEnv).toBe(withoutServiceEnv);
	});
});

describe("parseComposeServiceEnv", () => {
	test("parses an array of service mappings", () => {
		expect(
			parseComposeServiceEnv([
				{ serviceName: "web", env: { A: "1" } },
				{ serviceName: "db", env: { B: "2" } },
			]),
		).toEqual({ web: { A: "1" }, db: { B: "2" } });
	});

	test("parses a JSON string of mappings", () => {
		expect(parseComposeServiceEnv('[{"serviceName":"web","env":{"A":"1"}}]')).toEqual({ web: { A: "1" } });
	});

	test("parses an object wrapping composeServices", () => {
		expect(parseComposeServiceEnv({ composeServices: [{ serviceName: "web", env: { A: "1" } }] })).toEqual({
			web: { A: "1" },
		});
	});

	test("returns empty for invalid JSON, null, and junk entries", () => {
		expect(parseComposeServiceEnv("not-json")).toEqual({});
		expect(parseComposeServiceEnv(null)).toEqual({});
		expect(
			parseComposeServiceEnv([
				{ env: { A: "1" } },
				{ serviceName: "", env: { A: "1" } },
				{ serviceName: "db", env: {} },
			]),
		).toEqual({});
	});
});

describe("coerceServiceEnv", () => {
	test("keeps strings and stringifies numbers and booleans", () => {
		expect(coerceServiceEnv({ A: "1", B: 2, C: true })).toEqual({ A: "1", B: "2", C: "true" });
	});

	test("drops nested values and non-object input", () => {
		expect(coerceServiceEnv({ A: { nested: 1 }, B: ["x"] })).toEqual({});
		expect(coerceServiceEnv("nope")).toEqual({});
		expect(coerceServiceEnv([1])).toEqual({});
		expect(coerceServiceEnv(null)).toEqual({});
	});
});
