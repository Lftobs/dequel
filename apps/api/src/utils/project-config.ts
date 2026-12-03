import { isIP } from "node:net";
import type {
	BuildCachePolicy,
	ComposeMode,
	GitCloneMode,
	HealthCheckConfig,
	ImagePullPolicy,
	RestartPolicy,
} from "../types";

export const BUILD_TYPES = new Set(["railpack", "compose", "dockerfile"]);
export const SOURCE_TYPES = new Set(["git", "upload", "image"]);
export const GIT_PROVIDERS = new Set(["github", "gitlab", "bitbucket", "gitea", "generic"]);
export const GIT_CLONE_MODES = new Set<GitCloneMode>(["shallow", "full"]);
export const IMAGE_PULL_POLICIES = new Set<ImagePullPolicy>(["always", "if-not-present", "never"]);
export const RESTART_POLICIES = new Set<RestartPolicy>(["no", "always", "unless-stopped", "on-failure"]);
export const HEALTH_CHECK_TYPES = new Set(["none", "http", "tcp", "command"]);
export const BUILD_CACHE_POLICIES = new Set<BuildCachePolicy>(["default", "no-cache"]);
export const COMPOSE_MODES = new Set<ComposeMode>(["managed", "raw"]);

const COMPOSE_NETWORK_RE = /^[a-zA-Z0-9_.-]+$/;
const IMAGE_REF_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*$/;
const BUILD_ARG_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HOSTNAME_RE = /^(?=.{1,253}$)[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/;

const DENIED_RUN_FLAGS: Record<string, string> = {
	"-v": "volume mounts are managed by the platform",
	"--volume": "volume mounts are managed by the platform",
	"--mount": "volume mounts are managed by the platform",
	"-p": "port publishing is managed by the platform",
	"--publish": "port publishing is managed by the platform",
	"--publish-all": "port publishing is managed by the platform",
	"--net": "the container network is managed by the platform",
	"--network": "the container network is managed by the platform",
	"--restart": "the restart policy is managed by the platform",
	"--name": "container naming is managed by the platform",
	"--hostname": "container naming is managed by the platform",
	"--pid": "container namespaces are managed by the platform",
	"--ipc": "container namespaces are managed by the platform",
	"-u": "the container user is managed by the image",
	"--user": "the container user is managed by the image",
	"--privileged": "privileged mode is not allowed",
};

const ALLOWED_RUN_FLAGS = new Set([
	"--memory",
	"--memory-reservation",
	"--memory-swap",
	"--memory-swappiness",
	"--cpus",
	"--cpu-shares",
	"--cpu-period",
	"--cpu-quota",
	"--cpuset-cpus",
	"--cpuset-mems",
	"--label",
	"--env-file",
	"--ulimit",
	"--shm-size",
	"--workdir",
	"-l",
	"-w",
]);

const flagName = (token: string) => (token.startsWith("--") ? token.split("=", 1)[0] : token);

export const validateBuildArgs = (value: unknown): { value?: Record<string, string>; error?: string } => {
	if (value === undefined || value === null) return {};
	if (typeof value !== "object" || Array.isArray(value)) return { error: "buildArgs must be an object" };
	const input = value as Record<string, unknown>;
	const keys = Object.keys(input);
	if (keys.length > 50) return { error: "buildArgs accepts at most 50 entries" };
	const output: Record<string, string> = {};
	for (const key of keys) {
		if (!BUILD_ARG_KEY_RE.test(key)) {
			return { error: `buildArgs key ${JSON.stringify(key)} must match [A-Za-z_][A-Za-z0-9_]*` };
		}
		const raw = input[key];
		if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") {
			return { error: `buildArgs value for ${key} must be a string` };
		}
		const stringValue = String(raw);
		if (stringValue.length > 4096) {
			return { error: "buildArgs values must be at most 4096 characters" };
		}
		output[key] = stringValue;
	}
	return { value: output };
};

export const validateAddHosts = (value: unknown): { value?: string[]; error?: string } => {
	if (value === undefined || value === null) return {};
	if (!Array.isArray(value)) return { error: "addHosts must be an array" };
	const entries: string[] = [];
	const seen = new Set<string>();
	for (const raw of value) {
		const entry = String(raw).trim();
		if (!entry) continue;
		const separator = entry.indexOf(":");
		if (separator <= 0) {
			return { error: `addHosts entry ${JSON.stringify(entry)} must be formatted as host:ip` };
		}
		const host = entry.slice(0, separator);
		const ip = entry.slice(separator + 1);
		if (!HOSTNAME_RE.test(host)) {
			return { error: `addHosts entry ${JSON.stringify(entry)} has an invalid hostname` };
		}
		const unbracketed = ip.startsWith("[") && ip.endsWith("]") ? ip.slice(1, -1) : ip;
		if (unbracketed !== "host-gateway" && !isIP(unbracketed)) {
			return { error: `addHosts entry ${JSON.stringify(entry)} must map to an IPv4 or IPv6 address` };
		}
		const dedupeKey = `${host.toLowerCase()}:${unbracketed.toLowerCase()}`;
		if (seen.has(dedupeKey)) continue;
		seen.add(dedupeKey);
		entries.push(entry);
	}
	if (entries.length > 10) return { error: "addHosts accepts at most 10 entries" };
	return { value: entries };
};

export const validateCustomRunOptions = (value: unknown): { value?: string[]; error?: string } => {
	if (value === undefined || value === null) return {};
	if (!Array.isArray(value)) return { error: "customRunOptions must be an array" };
	const options: string[] = [];
	for (const raw of value) {
		const token = String(raw).trim();
		if (!token) continue;
		if (token.length > 256) return { error: "customRunOptions entries must be at most 256 characters" };
		if (token.startsWith("-")) {
			const name = flagName(token);
			const denied = DENIED_RUN_FLAGS[name];
			if (denied) {
				return { error: `customRunOptions flag ${name} is not allowed: ${denied}` };
			}
			if (!ALLOWED_RUN_FLAGS.has(name)) {
				return { error: `customRunOptions flag ${name} is not supported` };
			}
		}
		options.push(token);
	}
	if (options.length > 20) return { error: "customRunOptions accepts at most 20 entries" };
	return { value: options };
};

export const normalizeTags = (value: unknown): string[] => {
	if (!Array.isArray(value)) return [];
	return [
		...new Set(
			value
				.map((tag) => String(tag).trim().toLowerCase())
				.filter((tag) => tag.length > 0 && tag.length <= 32 && /^[a-z0-9][a-z0-9._-]*$/.test(tag)),
		),
	].slice(0, 20);
};

export const validateWatchPaths = (value: unknown): { value?: string[]; error?: string } => {
	if (value === undefined || value === null) return {};
	if (!Array.isArray(value)) return { error: "watchPaths must be an array" };
	const trimmed = value.map((path) => String(path).trim().toLowerCase());
	if (trimmed.some((path) => path.length > 200)) {
		return { error: "watchPaths entries must be at most 200 characters" };
	}
	if (trimmed.length > 50) return { error: "watchPaths accepts at most 50 entries" };
	return { value: [...new Set(trimmed.filter((path) => path.length > 0))] };
};

export const validateHealthCheck = (value: unknown): { value?: HealthCheckConfig; error?: string } => {
	if (value === undefined || value === null) return {};
	if (typeof value !== "object") return { error: "healthCheck must be an object" };
	const input = value as any;
	const type = String(input.type ?? "none");
	if (!HEALTH_CHECK_TYPES.has(type)) return { error: "healthCheck.type must be none, http, tcp, or command" };
	if (type === "none") return { value: { type: "none" } };
	const port = input.port === null || input.port === undefined ? null : Number(input.port);
	if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
		return { error: "healthCheck.port must be between 1 and 65535" };
	}
	const command = input.command ? String(input.command) : null;
	if (type === "command" && !command) return { error: "healthCheck.command is required for command checks" };
	const intervalSeconds = Number(input.intervalSeconds ?? 10);
	const timeoutSeconds = Number(input.timeoutSeconds ?? 3);
	const startPeriodSeconds = Number(input.startPeriodSeconds ?? 5);
	const retries = Number(input.retries ?? 3);
	if (intervalSeconds < 1 || intervalSeconds > 300) return { error: "healthCheck.intervalSeconds must be 1-300" };
	if (timeoutSeconds < 1 || timeoutSeconds > 300) return { error: "healthCheck.timeoutSeconds must be 1-300" };
	if (startPeriodSeconds < 0 || startPeriodSeconds > 600)
		return { error: "healthCheck.startPeriodSeconds must be 0-600" };
	if (retries < 1 || retries > 20) return { error: "healthCheck.retries must be 1-20" };
	return {
		value: {
			type: type as HealthCheckConfig["type"],
			path: type === "http" ? String(input.path || "/") : null,
			port,
			command: type === "command" ? command : null,
			intervalSeconds,
			timeoutSeconds,
			startPeriodSeconds,
			retries,
		},
	};
};

export const validateComposeMode = (value: unknown): { value?: ComposeMode; error?: string } => {
	if (value === undefined || value === null) return {};
	const mode = String(value);
	if (!COMPOSE_MODES.has(mode as ComposeMode)) return { error: "composeMode must be managed or raw" };
	return { value: mode as ComposeMode };
};

export const validateComposeNetworks = (value: unknown): { value?: string[]; error?: string } => {
	if (value === undefined || value === null) return {};
	if (!Array.isArray(value)) return { error: "composeNetworks must be an array" };
	const entries: string[] = [];
	const seen = new Set<string>();
	for (const raw of value) {
		const name = String(raw).trim();
		if (!name) continue;
		if (name.length > 64) return { error: "composeNetworks entries must be at most 64 characters" };
		if (!COMPOSE_NETWORK_RE.test(name)) {
			return { error: `composeNetworks entry ${JSON.stringify(name)} must match [a-zA-Z0-9_.-]+` };
		}
		if (seen.has(name)) continue;
		seen.add(name);
		entries.push(name);
	}
	if (entries.length > 5) return { error: "composeNetworks accepts at most 5 entries" };
	return { value: entries };
};

export const validateProjectConfig = (
	body: any,
	options: { partial?: boolean } = {},
): {
	error?: string;
	healthCheck?: HealthCheckConfig | null;
	tags?: string[];
	watchPaths?: string[];
	buildArgs?: Record<string, string>;
	buildCachePolicy?: BuildCachePolicy;
	addHosts?: string[];
	customRunOptions?: string[];
	composeMode?: ComposeMode;
	composeNetworks?: string[];
} => {
	if (body?.buildType !== undefined && !BUILD_TYPES.has(String(body.buildType))) {
		return { error: "buildType must be railpack, compose, or dockerfile" };
	}
	if (body?.sourceType !== undefined && !SOURCE_TYPES.has(String(body.sourceType))) {
		return { error: "sourceType must be git, upload, or image" };
	}
	if (body?.gitProvider !== undefined && !GIT_PROVIDERS.has(String(body.gitProvider))) {
		return { error: "gitProvider must be github, gitlab, bitbucket, gitea, or generic" };
	}
	if (body?.gitCloneMode !== undefined && !GIT_CLONE_MODES.has(String(body.gitCloneMode))) {
		return { error: "gitCloneMode must be shallow or full" };
	}
	if (body?.gitSubmodules !== undefined && typeof body.gitSubmodules !== "boolean") {
		return { error: "gitSubmodules must be a boolean" };
	}
	if (body?.gitLfs !== undefined && typeof body.gitLfs !== "boolean") {
		return { error: "gitLfs must be a boolean" };
	}
	if (body?.watchPaths !== undefined && !Array.isArray(body.watchPaths)) {
		return { error: "watchPaths must be an array" };
	}
	if (body?.imagePullPolicy !== undefined && !IMAGE_PULL_POLICIES.has(body.imagePullPolicy)) {
		return { error: "imagePullPolicy must be always, if-not-present, or never" };
	}
	if (body?.restartPolicy !== undefined && !RESTART_POLICIES.has(body.restartPolicy)) {
		return { error: "restartPolicy must be no, always, unless-stopped, or on-failure" };
	}
	if (body?.restartMaxRetries !== undefined && body.restartMaxRetries !== null) {
		const retries = Number(body.restartMaxRetries);
		if (!Number.isInteger(retries) || retries < 0 || retries > 100) {
			return { error: "restartMaxRetries must be 0-100" };
		}
	}
	if (body?.stopGracePeriodSeconds !== undefined && body.stopGracePeriodSeconds !== null) {
		const seconds = Number(body.stopGracePeriodSeconds);
		if (!Number.isInteger(seconds) || seconds < 0 || seconds > 300) {
			return { error: "stopGracePeriodSeconds must be 0-300" };
		}
	}
	if (body?.imageRef !== undefined && body.imageRef !== null && String(body.imageRef).trim()) {
		const imageRef = String(body.imageRef).trim();
		if (imageRef.length > 512 || !IMAGE_REF_RE.test(imageRef)) {
			return { error: "imageRef is not a valid image reference" };
		}
	}
	if (body?.dockerfilePath !== undefined && body.dockerfilePath !== null && String(body.dockerfilePath).length > 512) {
		return { error: "dockerfilePath is too long" };
	}
	if (body?.tags !== undefined && !Array.isArray(body.tags)) {
		return { error: "tags must be an array" };
	}
	if (body?.buildCachePolicy !== undefined && !BUILD_CACHE_POLICIES.has(String(body.buildCachePolicy))) {
		return { error: "buildCachePolicy must be default or no-cache" };
	}
	const watch = validateWatchPaths(body?.watchPaths);
	if (watch.error) return { error: watch.error };
	const health = validateHealthCheck(body?.healthCheck);
	if (health.error) return { error: health.error };
	const buildArgs = validateBuildArgs(body?.buildArgs);
	if (buildArgs.error) return { error: buildArgs.error };
	const addHosts = validateAddHosts(body?.addHosts);
	if (addHosts.error) return { error: addHosts.error };
	const customRunOptions = validateCustomRunOptions(body?.customRunOptions);
	if (customRunOptions.error) return { error: customRunOptions.error };
	const composeMode = validateComposeMode(body?.composeMode);
	if (composeMode.error) return { error: composeMode.error };
	const composeNetworks = validateComposeNetworks(body?.composeNetworks);
	if (composeNetworks.error) return { error: composeNetworks.error };
	if (!options.partial) {
		const sourceType = String(body?.sourceType ?? "git");
		if (sourceType === "image" && !String(body?.imageRef ?? "").trim()) {
			return { error: "imageRef is required when sourceType is image" };
		}
		if (String(body?.buildType ?? "railpack") === "dockerfile" && sourceType === "image") {
			return { error: "A Docker image source cannot use the dockerfile build method" };
		}
	}
	return {
		healthCheck: health.value,
		tags: body?.tags !== undefined ? normalizeTags(body.tags) : undefined,
		watchPaths: watch.value,
		buildArgs: buildArgs.value,
		buildCachePolicy:
			body?.buildCachePolicy !== undefined ? (String(body.buildCachePolicy) as BuildCachePolicy) : undefined,
		addHosts: addHosts.value,
		customRunOptions: customRunOptions.value,
		composeMode: composeMode.value,
		composeNetworks: composeNetworks.value,
	};
};
