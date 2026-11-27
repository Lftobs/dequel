const MEMBER_EXCEPTION_PATTERNS = [
	/^\/api\/projects\/[^/]+\/(scaling|alerts|volumes|shared-env-links)(\/|$)/,
	/^\/api\/deployments\/[^/]+\/diagnose$/,
];

const MEMBER_SURFACE_PATTERNS = [
	/^\/api\/projects(\/|$)/,
	/^\/api\/deployments(\/|$)/,
	/^\/api\/domains(\/|$)/,
	/^\/api\/environments(\/|$)/,
	/^\/api\/env-vars(\/|$)/,
	/^\/api\/templates(\/|$)/,
	/^\/api\/server\/ip$/,
	/^\/api\/auth\/totp\/(setup|enable|disable)$/,
];

export const memberCanAccessPath = (path: string, method: string): boolean => {
	if (MEMBER_EXCEPTION_PATTERNS.some((pattern) => pattern.test(path))) return false;
	if (/^\/api\/teams(\/|$)/.test(path)) return method === "GET";
	return MEMBER_SURFACE_PATTERNS.some((pattern) => pattern.test(path));
};
