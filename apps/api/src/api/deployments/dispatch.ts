import { recordDeploymentFailure } from "../../db/repo";
import { executorFor } from "../../executors/dispatch";
import { orchestrator } from "../../orchestrator";
import { summarizeDeploymentError } from "../../orchestrator/deployment-errors";
import type { Deployment, Project, Server } from "../../types";

export const dispatchDeployment = async (deployment: Deployment, project: Project | null, server: Server) => {
	if (server.mode === "local") {
		orchestrator.enqueue(deployment.id);
		return;
	}
	if (!project) throw new Error("Remote deployment requires a project");
	if (deployment.sourceType !== "git" && deployment.sourceType !== "image")
		throw new Error("Remote servers currently support Git and image deployments only");
	const executor = executorFor(server.mode);
	if (server.mode === "ssh") {
		void executor.deploy({ deployment, project, server }).catch(async (error) => {
			console.error(`[SSH Executor] Deployment ${deployment.id} failed:`, error);
			await recordDeploymentFailure({
				deploymentId: deployment.id,
				reason: summarizeDeploymentError(error),
				source: "dispatch",
			}).catch((e) => console.error(`[SSH Executor] Failed to record failure for ${deployment.id}:`, e));
		});
		return;
	}
	await executor.deploy({ deployment, project, server });
};
