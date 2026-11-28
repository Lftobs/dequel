import { Elysia } from "elysia";
import { fixdiagRoutes } from "../fixdiag/routes";
import { agentRoutes } from "./agents";
import { alertsRoutes } from "./alerts";
import { apiKeysRoutes } from "./api-keys";
import { auditLogsRoutes } from "./audit-logs";
import { authRoutes } from "./auth";
import { authMiddleware } from "./auth-middleware";
import { backupRoutes } from "./backups";
import { databasesRoutes } from "./databases";
import { deploymentsRoutes } from "./deployments";
import { domainsRoutes } from "./domains";
import { envVarsRoutes } from "./env-vars";
import { environmentsRoutes } from "./environments";
import { githubRoutes } from "./github";
import { healthRoutes } from "./health";
import { logDrainsRoutes } from "./log-drains";
import { mountsRoutes } from "./mounts";
import { notificationsRoutes } from "./notifications";
import { oauthProvidersRoutes } from "./oauth-providers";
import { openApiRoutes } from "./openapi";
import { projectsRoutes } from "./projects";
import { projectAccessRoutes } from "./projects/access";
import { projectAutomationRoutes } from "./projects/automation";
import { projectComposeRoutes } from "./projects/compose";
import { projectLogRoutes } from "./projects/logs";
import { projectStatusRoutes } from "./projects/status";
import { prometheusRoutes } from "./prometheus";
import { rateLimitMiddleware } from "./rate-limit";
import { registriesRoutes } from "./registries";
import { fail } from "./response";
import { routesRoutes } from "./routes";
import { scalingRoutes } from "./scaling";
import { serverInfoRoutes } from "./server-info";
import { serversRoutes } from "./servers";
import { settingsRoutes } from "./settings";
import { llmSettingsRoutes } from "./settings/llm";
import { sharedEnvLinksRoutes, sharedEnvVarsRoutes } from "./shared-env-vars";
import { sshKeysRoutes } from "./ssh-keys";
import { tasksRoutes } from "./tasks";
import { teamsRoutes } from "./teams/index";
import { teamInvitationsRoutes } from "./teams/invitations";
import { teamMembersRoutes } from "./teams/members";
import { templateRoutes } from "./templates";
import { usersRoutes } from "./users";
import { volumesRoutes } from "./volumes";

const INTERNAL_ERROR =
	/Failed query:|params:|getaddrinfo|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|timeout exceeded|node:internal|Cannot read propert|is not a function|is not a constructor|Unexpected token/i;

import { captureTelemetry } from "../utils/telemetry";

export const apiRoutes = new Elysia({
	prefix: "/api",
})
	.onError(({ error, set, path }) => {
		const err = error as { status?: number; message?: string; name?: string };
		set.status = typeof err?.status === "number" ? err.status : 500;
		const message = err?.message ?? "Internal server error";

		if (set.status >= 500) {
			captureTelemetry("server_error", {
				path,
				status: set.status,
				error_name: err?.name || "UnhandledServerError",
			}).catch(() => {});
		}

		if (set.status >= 500 || INTERNAL_ERROR.test(message)) {
			console.error("[API] Unhandled error:", error);
			return fail("Internal server error");
		}
		return fail(message);
	})
	.use(rateLimitMiddleware)
	.use(authRoutes)
	.use(openApiRoutes)
	.use(authMiddleware)
	.use(auditLogsRoutes)
	.use(agentRoutes)
	.use(healthRoutes)
	.use(projectsRoutes)
	.use(projectAutomationRoutes)
	.use(projectComposeRoutes)
	.use(projectLogRoutes)
	.use(projectStatusRoutes)
	.use(projectAccessRoutes)
	.use(teamsRoutes)
	.use(teamMembersRoutes)
	.use(teamInvitationsRoutes)
	.use(usersRoutes)
	.use(registriesRoutes)
	.use(oauthProvidersRoutes)
	.use(notificationsRoutes)
	.use(templateRoutes)
	.use(deploymentsRoutes)
	.use(environmentsRoutes)
	.use(envVarsRoutes)
	.use(sharedEnvVarsRoutes)
	.use(sharedEnvLinksRoutes)
	.use(tasksRoutes)
	.use(mountsRoutes)
	.use(logDrainsRoutes)
	.use(sshKeysRoutes)
	.use(volumesRoutes)
	.use(databasesRoutes)
	.use(domainsRoutes)
	.use(scalingRoutes)
	.use(serversRoutes)
	.use(serverInfoRoutes)
	.use(apiKeysRoutes)
	.use(prometheusRoutes)
	.use(alertsRoutes)
	.use(githubRoutes)
	.use(settingsRoutes)
	.use(llmSettingsRoutes)
	.use(fixdiagRoutes)
	.use(routesRoutes)
	.use(backupRoutes);
