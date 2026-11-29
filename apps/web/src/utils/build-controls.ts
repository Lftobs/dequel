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

const BUILD_ARG_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const flagName = (token: string) => (token.startsWith("--") ? token.split("=", 1)[0] : token);

export const checkRunOptionToken = (token: string): string | null => {
	const trimmed = token.trim();
	if (!trimmed) return "Enter a docker run option token";
	if (trimmed.length > 256) return "Option tokens must be at most 256 characters";
	if (trimmed.startsWith("-")) {
		const name = flagName(trimmed);
		const denied = DENIED_RUN_FLAGS[name];
		if (denied) return `${name} is not allowed: ${denied}`;
		if (!ALLOWED_RUN_FLAGS.has(name)) return `${name} is not supported`;
	}
	return null;
};

export const checkBuildArgKey = (key: string): string | null => {
	const trimmed = key.trim();
	if (!trimmed) return "Key is required";
	if (!BUILD_ARG_KEY_RE.test(trimmed)) return "Keys may only contain letters, digits, and underscores";
	return null;
};
