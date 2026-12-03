import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { buildRemoteComposeScript } from "../ssh-compose-script";

const input = {
	deploymentId: "abc123",
	workspaceRoot: "/home/admin/.dequel/workspace",
	gitUrl: "https://github.com/owner/repo",
	commitSha: null,
	projectName: "test",
	dockerNetwork: "dequel_net",
	environmentVariables: [{ key: "PASS", value: "pa$w0rd" }],
};

const rawInput = {
	...input,
	environmentVariables: [],
	composeMode: "raw" as const,
	composeNetworks: ["legacy", "shared_net"],
	serviceEnv: { web: { TOKEN: "service" } },
	previousStacks: ["deploy-old1", "legacy-stack"],
};

const expectShellParseable = (script: string) => {
	expect(() => execFileSync("bash", ["-n"], { input: script, encoding: "utf8" })).not.toThrow();
};

describe("buildRemoteComposeScript", () => {
	test("escapes dollar signs before writing the env override so compose interpolation cannot eat them", () => {
		const script = buildRemoteComposeScript(input);
		expect(script).toContain('json.dumps(v.replace("$", "$$"))');
	});

	test("emits a shell-parseable script", () => {
		expect(() => buildRemoteComposeScript(input)).not.toThrow();
		expect(buildRemoteComposeScript(input)).toContain("git clone --depth 1");
		expectShellParseable(buildRemoteComposeScript(input));
	});

	test("managed script writes the per-service env record and the networks override", () => {
		const script = buildRemoteComposeScript({
			...input,
			composeNetworks: ["legacy"],
			serviceEnv: { web: { TOKEN: "service" } },
		});
		expect(script).toContain("DEQUEL_SERVICE_ENV=");
		expect(script).toContain('"web":{"TOKEN":"service"}');
		expect(script).toContain("dequel-networks-override.yml");
		expect(script).toContain('lines.append("      - %s" % n)');
		expectShellParseable(script);
	});
});

describe("buildRemoteComposeScript in raw mode", () => {
	const script = buildRemoteComposeScript(rawInput);

	test("never writes an env file, an env override, or a project rename", () => {
		expect(script).not.toContain("cat > .env << 'ENVEOF'");
		expect(script).not.toContain("dequel-env-override.yml");
		expect(script).not.toContain("DEQUEL_EXTRA_ENV");
		expect(script).not.toContain("DEQUEL_SERVICE_ENV");
		expect(script).not.toContain("-p deploy-");
		expect(script).toContain('docker compose -f "$COMPOSE_FILE" up -d');
	});

	test("verifies configured networks against the external networks declared by the file", () => {
		expect(script).toContain("external_names");
		expect(script).toContain(
			'[compose] ERROR: raw compose file does not declare external network(s): " + ", ".join(missing)',
		);
		expect(script).not.toContain("dequel-networks-override.yml");
	});

	test("tears down previous stacks before starting the new one", () => {
		const lines = script.split("\n");
		const announceIdx = lines.findIndex((line) => line.includes("Removing previous stack(s)"));
		const legacyDownIdx = lines.findIndex((line) =>
			line.includes(`if [ "$RAW_STACK_NAME" != 'legacy-stack' ]; then docker compose -p 'legacy-stack' down`),
		);
		const deployDownIdx = lines.findIndex((line) =>
			line.includes(`if [ "$RAW_STACK_NAME" != 'deploy-old1' ]; then docker compose -p 'deploy-old1' down`),
		);
		const upIdx = lines.findIndex((line) => line.includes('docker compose -f "$COMPOSE_FILE" up -d'));
		expect(announceIdx).toBeGreaterThanOrEqual(0);
		expect(legacyDownIdx).toBeGreaterThan(announceIdx);
		expect(deployDownIdx).toBeGreaterThan(announceIdx);
		expect(upIdx).toBeGreaterThan(legacyDownIdx);
		expect(upIdx).toBeGreaterThan(deployDownIdx);
	});

	test("keeps the stack name derived from the compose file and the workspace", () => {
		expect(script).toContain('echo "DONE:$RAW_STACK_NAME"');
		expect(script).not.toContain("DONE:deploy-");
		expectShellParseable(script);
	});
});
