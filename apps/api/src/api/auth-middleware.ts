import type { Elysia } from "elysia";
import { memberCanAccessPath } from "./member-surface";
import { fail } from "./response";

const BYPASS_PATHS = new Set([
	"/api/auth/login",
	"/api/auth/register",
	"/api/auth/logout",
	"/api/auth/refresh",
	"/api/auth/me",
	"/api/auth/totp/verify",
	"/api/health",
	"/api/github/callback",
	"/api/github/webhook",
	"/api/agents/register",
	"/api/agents/p2p-sync",
	"/api/openapi.json",
	"/api/docs",
]);

export const authMiddleware = (app: Elysia) =>
	app.onBeforeHandle(async ({ request, set, path }) => {
		if (BYPASS_PATHS.has(path)) return;
		if (path.startsWith("/api/webhooks/deploy/")) return;
		if (path.startsWith("/api/auth/oauth/")) return;

		const cookie = request.headers.get("cookie") || "";
		const match = cookie.match(/(?:^|;\s*)dequl_session=([^;]+)/);
		if (match) {
			const { verifyAccessToken } = await import("../utils/auth");
			const payload = await verifyAccessToken(match[1]);
			if (payload) {
				const { resolveSessionUser } = await import("./auth/session");
				const user = await resolveSessionUser(payload);
				if (!user || user.disabledAt) {
					set.status = 401;
					return fail("Authentication required");
				}
				(request as any).dequelUser = user;
				(request as any).dequelActor = { type: "user", id: payload.sub };
				if (user.instanceRole !== "member") return;
				if (memberCanAccessPath(path, request.method)) return;
				set.status = 403;
				return fail("Instance member role required");
			}
		}

		const authHeader = request.headers.get("authorization");
		if (authHeader?.startsWith("Bearer ")) {
			const token = authHeader.slice(7);
			if (token) {
				const { validateApiKey } = await import("../db/repo");
				const { canPerformMethod, parsePermissions, requiredPermissionForMethod } = await import(
					"../utils/permissions"
				);
				const key = await validateApiKey(token);
				if (!key) {
					set.status = 401;
					return fail("Invalid API key");
				}
				(request as any).dequelActor = { type: "api_key", id: key.id };
				if (!canPerformMethod(parsePermissions(key.permissions), request.method)) {
					set.status = 403;
					return fail(`API key is missing the ${requiredPermissionForMethod(request.method)} scope`);
				}
				if (key.projectId) {
					(request as any).dequelProjectScope = key.projectId;
					const allowed =
						path.startsWith(`/api/projects/${key.projectId}`) ||
						path.startsWith("/api/deployments") ||
						path === "/api/projects";
					if (!allowed) {
						set.status = 403;
						return fail("API key is scoped to a single project");
					}
					if (path === "/api/projects") {
						set.status = 403;
						return fail("Project-scoped keys cannot list all projects");
					}
					if (path === "/api/deployments" && request.method === "GET") {
						(request as any).dequelProjectScopeOnly = true;
					}
					if (path === "/api/deployments" && request.method === "POST") {
						(request as any).dequelDeploymentScope = key.projectId;
					}
				}
				return;
			}
		}

		set.status = 401;
		return fail("Authentication required");
	});
