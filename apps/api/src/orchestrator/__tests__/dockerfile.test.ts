import { describe, expect, test } from "bun:test";
import { buildDockerfileArgs } from "../dockerfile";

describe("buildDockerfileArgs", () => {
	test("builds a plain docker build command with a default Dockerfile", () => {
		expect(buildDockerfileArgs({ imageTag: "app:abc" })).toEqual([
			"build",
			"-t",
			"app:abc",
			"-f",
			"Dockerfile",
			"--progress",
			"plain",
			".",
		]);
	});

	test("includes custom path, target, build args, and no-cache", () => {
		const args = buildDockerfileArgs({
			imageTag: "app:abc",
			dockerfilePath: "docker/Dockerfile.prod",
			target: "runtime",
			buildArgs: [
				{ key: "NODE_ENV", value: "production" },
				{ key: "SENTRY_DSN", value: "https://example" },
			],
			clearCache: true,
			targetArgs: ["-H", "ssh://root@example"],
		});
		expect(args.slice(0, 2)).toEqual(["-H", "ssh://root@example"]);
		expect(args).toContain("docker/Dockerfile.prod");
		expect(args.join(" ")).toContain("--target runtime");
		expect(args.join(" ")).toContain("--build-arg NODE_ENV=production");
		expect(args.join(" ")).toContain("--build-arg SENTRY_DSN=https://example");
		expect(args).toContain("--no-cache");
		expect(args.at(-1)).toBe(".");
	});

	test("injects SOURCE_COMMIT as a build arg only when the commit sha is known", () => {
		const withSha = buildDockerfileArgs({
			imageTag: "app:abc",
			sourceCommit: "9f83c1a2b7c4d5e6f8a9b0c1d2e3f4a5b6c7d8e9",
			buildArgs: [{ key: "NODE_ENV", value: "production" }],
		});
		expect(withSha.join(" ")).toContain("--build-arg NODE_ENV=production");
		expect(withSha.join(" ")).toContain("--build-arg SOURCE_COMMIT=9f83c1a2b7c4d5e6f8a9b0c1d2e3f4a5b6c7d8e9");
		expect(withSha.indexOf("SOURCE_COMMIT=9f83c1a2b7c4d5e6f8a9b0c1d2e3f4a5b6c7d8e9")).toBeGreaterThan(
			withSha.indexOf("NODE_ENV=production"),
		);

		const withoutSha = buildDockerfileArgs({
			imageTag: "app:abc",
			sourceCommit: null,
			buildArgs: [{ key: "NODE_ENV", value: "production" }],
		});
		expect(withoutSha.join(" ")).not.toContain("SOURCE_COMMIT");
	});

	test("passes add-host entries through as --add-host flags", () => {
		const args = buildDockerfileArgs({
			imageTag: "app:abc",
			addHosts: ["api.local:10.0.0.5", "v6.host:2001:db8::1"],
		});
		expect(args.join(" ")).toContain("--add-host api.local:10.0.0.5");
		expect(args.join(" ")).toContain("--add-host v6.host:2001:db8::1");
		expect(args.at(-1)).toBe(".");
	});

	test("composes the full build command with every control in order", () => {
		const args = buildDockerfileArgs({
			imageTag: "app:abc",
			dockerfilePath: "docker/Dockerfile.prod",
			target: "runtime",
			buildArgs: [{ key: "NODE_ENV", value: "production" }],
			addHosts: ["db:10.0.0.1"],
			sourceCommit: "c0ffee",
			clearCache: true,
		});
		const joined = args.join(" ");
		expect(joined).toContain("--target runtime");
		expect(joined).toContain("--build-arg NODE_ENV=production");
		expect(joined).toContain("--build-arg SOURCE_COMMIT=c0ffee");
		expect(joined).toContain("--add-host db:10.0.0.1");
		expect(joined).toContain("--no-cache");
		expect(args.at(-1)).toBe(".");
	});

	test("stays byte-identical to the default command when no controls are set", () => {
		expect(buildDockerfileArgs({ imageTag: "app:abc" })).toEqual([
			"build",
			"-t",
			"app:abc",
			"-f",
			"Dockerfile",
			"--progress",
			"plain",
			".",
		]);
		expect(buildDockerfileArgs({ imageTag: "app:abc", buildArgs: [], addHosts: [], sourceCommit: null })).toEqual([
			"build",
			"-t",
			"app:abc",
			"-f",
			"Dockerfile",
			"--progress",
			"plain",
			".",
		]);
	});
});
