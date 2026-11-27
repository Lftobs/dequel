import { createRootRoute, createRoute, createRouter, Outlet } from "@tanstack/react-router";
import { Layout } from "../components/Layout";
import { AuditLogs } from "./AuditLogs";
import { CreateDatabasePage } from "./CreateDatabasePage";
import { CreateProjectPage } from "./CreateProjectPage";
import { Dashboard } from "./Dashboard";
import { DatabaseDetail } from "./DatabaseDetail";
import { Databases } from "./Databases";
import { DeploymentDetailPage } from "./DeploymentDetailPage";
import { Keys } from "./Keys";
import { Login } from "./Login";
import { ProjectDetail } from "./ProjectDetail";
import { Register } from "./Register";
import { Settings } from "./Settings";
import { SharedEnv } from "./SharedEnv";
import { TeamDetail } from "./TeamDetail";
import { Teams } from "./Teams";
import { TemplatesPage } from "./TemplatesPage";
import { Users } from "./Users";

const rootRoute = createRootRoute({
	component: () => (
		<Layout>
			<Outlet />
		</Layout>
	),
});

const indexRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/",
	component: Dashboard,
});

const loginRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/login",
	component: Login,
});

const registerRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/register",
	component: Register,
	validateSearch: (search: Record<string, unknown>): { token?: string } => ({
		token: typeof search.token === "string" ? search.token : undefined,
	}),
});

const teamsRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/teams",
	component: Teams,
});

const TeamDetailPage = () => {
	const { teamId } = teamDetailRoute.useParams();
	return <TeamDetail teamId={teamId} />;
};

const teamDetailRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/teams/$teamId",
	component: TeamDetailPage,
});

const usersRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/users",
	component: Users,
});

const settingsRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/settings",
	component: Settings,
});

const createProjectRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/projects/new",
	component: CreateProjectPage,
});

const templatesRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/templates",
	component: TemplatesPage,
});

const databasesRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/databases",
	component: Databases,
});

const createDatabaseRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/databases/new",
	component: CreateDatabasePage,
});

const DatabaseDetailPage = () => {
	const { databaseId } = databaseDetailRoute.useParams();
	return <DatabaseDetail databaseId={databaseId} />;
};

const databaseDetailRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/databases/$databaseId",
	component: DatabaseDetailPage,
});

const keysRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/keys",
	component: Keys,
});

const sharedEnvRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/shared-env",
	component: SharedEnv,
});

const auditLogsRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/audit",
	component: AuditLogs,
});

const ProjectPage = () => {
	const { projectId } = projectRoute.useParams();
	return <ProjectDetail projectId={projectId} />;
};

const projectRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/project/$projectId",
	component: ProjectPage,
	validateSearch: (search: Record<string, unknown>): { tab: string; section: string | undefined; env?: string } => ({
		tab: (search.tab as string) || "deployments",
		section: typeof search.section === "string" ? search.section : undefined,
		env: typeof search.env === "string" ? search.env : undefined,
	}),
});

const ProjectDeploymentDetailPage = () => {
	const { projectId, deploymentId } = projectDeploymentDetailRoute.useParams();
	return <DeploymentDetailPage projectId={projectId} deploymentId={deploymentId} />;
};

const projectDeploymentDetailRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/project/$projectId/deployments/$deploymentId",
	component: ProjectDeploymentDetailPage,
});

const routeTree = rootRoute.addChildren([
	indexRoute,
	loginRoute,
	registerRoute,
	teamsRoute,
	teamDetailRoute,
	usersRoute,
	settingsRoute,
	databasesRoute,
	createDatabaseRoute,
	databaseDetailRoute,
	keysRoute,
	sharedEnvRoute,
	auditLogsRoute,
	projectRoute,
	projectDeploymentDetailRoute,
	createProjectRoute,
	templatesRoute,
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}
