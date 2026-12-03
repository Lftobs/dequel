const yamlScalar = (value: string): string => JSON.stringify(value).split("$").join("$$");

export interface ComposeEnvRow {
	key: string;
	value: string;
	scope?: string;
}

export type ComposeServiceEnv = Record<string, Record<string, string>>;

export const coerceServiceEnv = (env: unknown): Record<string, string> => {
	if (!env || typeof env !== "object" || Array.isArray(env)) return {};
	const output: Record<string, string> = {};
	for (const [key, raw] of Object.entries(env as Record<string, unknown>)) {
		if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") {
			output[key] = String(raw);
		}
	}
	return output;
};

export const parseComposeServiceEnv = (composeServicesJson: unknown): ComposeServiceEnv => {
	let parsed: unknown = composeServicesJson;
	if (typeof parsed === "string") {
		try {
			parsed = JSON.parse(parsed);
		} catch {
			return {};
		}
	}
	const list = Array.isArray(parsed)
		? parsed
		: Array.isArray((parsed as any)?.composeServices)
			? (parsed as any).composeServices
			: [];
	const serviceEnv: ComposeServiceEnv = {};
	for (const entry of list) {
		if (!entry || typeof entry !== "object") continue;
		const { serviceName, env } = entry as { serviceName?: unknown; env?: unknown };
		if (typeof serviceName !== "string" || !serviceName.trim()) continue;
		const coerced = coerceServiceEnv(env);
		if (Object.keys(coerced).length === 0) continue;
		serviceEnv[serviceName] = coerced;
	}
	return serviceEnv;
};

export const splitEnvByScope = (rows: ComposeEnvRow[]): { runtime: [string, string][]; build: [string, string][] } => {
	const runtime: [string, string][] = [];
	const build: [string, string][] = [];
	for (const row of rows) {
		if (row.scope !== "build") runtime.push([row.key, row.value]);
		if (row.scope !== "runtime") build.push([row.key, row.value]);
	}
	return { runtime, build };
};

export const buildComposeScopedOverrideYaml = (
	serviceNames: string[],
	buildServiceNames: string[],
	rows: ComposeEnvRow[],
	serviceEnv: ComposeServiceEnv = {},
): string => {
	const { runtime, build } = splitEnvByScope(rows);
	const hasServiceEnv = serviceNames.some((name) => Object.keys(serviceEnv[name] ?? {}).length > 0);
	if (serviceNames.length === 0 || (runtime.length === 0 && build.length === 0 && !hasServiceEnv)) return "";
	const buildSet = new Set(buildServiceNames);
	const lines = ["services:"];
	let emitted = 0;
	for (const serviceName of serviceNames) {
		if (!serviceName.trim()) continue;
		const isBuildService = buildSet.has(serviceName);
		const serviceRows = serviceEnv[serviceName] ?? {};
		const hasEnv = runtime.length > 0 || Object.keys(serviceRows).length > 0;
		if (!isBuildService && !hasEnv) continue;
		emitted += 1;
		lines.push(`  ${serviceName}:`);
		if (hasEnv) {
			const merged: [string, string][] = [];
			const seen = new Set<string>();
			for (const [key, value] of runtime) {
				merged.push([key, key in serviceRows ? serviceRows[key] : value]);
				seen.add(key);
			}
			for (const [key, value] of Object.entries(serviceRows)) {
				if (!seen.has(key)) merged.push([key, value]);
			}
			if (merged.length > 0) {
				lines.push("    environment:");
				for (const [key, value] of merged) {
					lines.push(`      ${key}: ${yamlScalar(value)}`);
				}
			}
		}
		if (isBuildService && build.length > 0) {
			lines.push("    build:");
			lines.push("      args:");
			for (const [key, value] of build) {
				lines.push(`        ${key}: ${yamlScalar(value)}`);
			}
		}
	}
	return emitted > 0 ? `${lines.join("\n")}\n` : "";
};
