import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeft, FolderKanban } from "lucide-react";
import { useEffect, useRef } from "react";
import * as api from "../api/client";
import { AccessTab } from "../components/project/access/AccessTab";
import { AlertsTab } from "../components/project/alerts/AlertsTab";
import { DeploymentsTab } from "../components/project/deployments/DeploymentsTab";
import { DomainsTab } from "../components/project/domains/DomainsTab";
import { EnvironmentSwitcher } from "../components/project/environments/EnvironmentSwitcher";
import { EnvVarsTab } from "../components/project/envtab/EnvVarsTab";
import { LogsTab } from "../components/project/logs/LogsTab";
import { ObservabilityTab } from "../components/project/observability/ObservabilityTab";
import { ScalingTab } from "../components/project/scaling/ScalingTab";
import { ProjectSettingsTab } from "../components/project/settings/ProjectSettingsTab";
import { StorageTab } from "../components/project/storage/StorageTab";
import { TasksTab } from "../components/project/tasks/TasksTab";
import { Button } from "../components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { useDeployments } from "../hooks/useDeployments";
import { useProject } from "../hooks/useProjects";
import type { Environment } from "../types";

interface ProjectSearch {
	tab?: string;
	section?: string;
	env?: string;
}

export function ProjectDetail({ projectId }: { projectId: string }) {
	const { data: project, isLoading } = useProject(projectId);
	const { data: deploymentsData } = useDeployments(projectId, 0, 10);
	const navigate = useNavigate();
	const search = useSearch({ strict: false }) as ProjectSearch;
	const rawTab = search.tab || "deployments";
	const activeTab = rawTab === "compose" ? "settings" : rawTab === "volumes" ? "storage" : rawTab;
	const tabsListRef = useRef<HTMLDivElement>(null);

	const { data: accessData } = useQuery({
		queryKey: ["project-access", projectId],
		queryFn: () => api.getProjectAccess(projectId),
		retry: false,
	});
	const showAccessTab = accessData !== undefined;
	const activeTabValue = activeTab === "access" && !showAccessTab ? "deployments" : activeTab;

	const environments = (project?.environments ?? [])
		.slice()
		.sort((a, b) => (a.slug === "production" ? 0 : 1) - (b.slug === "production" ? 0 : 1));
	const requestedEnvSlug = search.env || "production";
	const selectedEnvironment: Environment | null =
		environments.find((e) => e.slug === requestedEnvSlug) ??
		environments.find((e) => e.slug === "production") ??
		environments[0] ??
		null;
	const selectedSlug = selectedEnvironment?.slug ?? "production";

	const handleEnvSelect = (slug: string) => {
		navigate({ search: { ...search, env: slug } as any });
	};

	const handleTabChange = (val: string) => {
		navigate({ search: { tab: val, env: selectedSlug } as any });
	};

	useEffect(() => {
		if (!tabsListRef.current) return;
		const activeTrigger = tabsListRef.current.querySelector(`[data-value="${activeTabValue}"]`) as HTMLElement | null;
		if (activeTrigger) {
			activeTrigger.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
		}
	}, [activeTabValue]);

	if (isLoading)
		return (
			<div className="min-h-[50vh] flex flex-col items-center justify-center space-y-4 select-none">
				<div className="w-10 h-10 border-2 border-amber-500 border-t-transparent rounded-full animate-spin" />
				<div className="text-zinc-500 text-xs tracking-wider uppercase font-mono">Loading Service Config...</div>
			</div>
		);
	if (!project)
		return (
			<div className="min-h-[60vh] flex flex-col items-center justify-center text-center p-6 select-none">
				<div className="w-16 h-16 rounded-2xl bg-gradient-to-b from-[#1a1a1f] to-[#121215] border border-[#222227] flex items-center justify-center mb-6 shadow-xl relative overflow-hidden group">
					<div className="absolute inset-0 bg-gradient-to-tr from-amber-500/10 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
					<FolderKanban className="h-7 w-7 text-amber-500" />
				</div>
				<h2 className="text-2xl font-bold text-zinc-100 tracking-tight mb-2">Project Not Found</h2>
				<p className="text-zinc-500 text-xs max-w-sm leading-normal mb-8">
					The project you are looking for does not exist, has been deleted, or you might not have access to it in this
					workspace.
				</p>
				<Button
					onClick={() => navigate({ to: "/" })}
					className="bg-[#141418] border border-[#222227] hover:bg-[#1a1a21] hover:border-[#33333b] text-zinc-350 hover:text-white text-xs h-9 px-5 rounded-lg flex items-center gap-2 transition-all shadow-md"
				>
					<ArrowLeft className="h-3.5 w-3.5" /> Back to Dashboard
				</Button>
			</div>
		);

	const activeDeployment = deploymentsData?.items?.find((d) => d.status === "running");
	const liveUrl = activeDeployment?.liveUrl;

	return (
		<div>
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
				<div className="flex items-start sm:items-center gap-3 min-w-0">
					<Button
						variant="ghost"
						size="icon"
						onClick={() => navigate({ to: "/" })}
						className="h-8 w-8 text-muted-foreground shrink-0 mt-0.5 sm:mt-0"
					>
						<ArrowLeft className="h-4 w-4" />
					</Button>
					<div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center font-bold text-sm shrink-0">
						{project.name.charAt(0).toUpperCase()}
					</div>
					<div className="min-w-0">
						<div className="flex flex-wrap items-center gap-2">
							<h1 className="text-xl font-bold text-foreground truncate">{project.name}</h1>
							{liveUrl && (
								<a
									href={liveUrl}
									target="_blank"
									rel="noreferrer"
									className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 px-2 py-0.5 rounded-full transition-all duration-200 truncate max-w-[240px]"
								>
									<span className="truncate">{liveUrl}</span> ↗
								</a>
							)}
						</div>
						{project.description && (
							<p className="text-muted-foreground text-xs sm:text-sm mt-0.5 line-clamp-2">{project.description}</p>
						)}
					</div>
				</div>
			</div>

			<div className="mb-5">
				<EnvironmentSwitcher
					projectId={projectId}
					environments={environments}
					selected={selectedEnvironment}
					onSelect={handleEnvSelect}
				/>
			</div>

			<Tabs value={activeTabValue} onValueChange={handleTabChange} className="space-y-4">
				<TabsList ref={tabsListRef} className="mb-6">
					<TabsTrigger value="deployments">Deployments</TabsTrigger>
					<TabsTrigger value="env-vars">Env Vars</TabsTrigger>
					<TabsTrigger value="storage">Storage</TabsTrigger>
					<TabsTrigger value="domains">Domains</TabsTrigger>
					<TabsTrigger value="scaling">Scaling</TabsTrigger>
					<TabsTrigger value="tasks">Tasks</TabsTrigger>
					<TabsTrigger value="alerts">Alerts</TabsTrigger>
					<TabsTrigger value="observability">Observability</TabsTrigger>
					<TabsTrigger value="logs">Logs</TabsTrigger>
					{showAccessTab && <TabsTrigger value="access">Access</TabsTrigger>}
					<TabsTrigger value="settings">Settings</TabsTrigger>
				</TabsList>

				<TabsContent value="deployments">
					<DeploymentsTab projectId={projectId} environment={selectedEnvironment} />
				</TabsContent>
				<TabsContent value="env-vars">
					<EnvVarsTab projectId={projectId} environment={selectedEnvironment} />
				</TabsContent>
				<TabsContent value="storage">
					<StorageTab
						projectId={projectId}
						environments={environments}
						defaultEnvironmentId={selectedEnvironment?.id ?? null}
					/>
				</TabsContent>
				<TabsContent value="domains">
					<DomainsTab projectId={projectId} environment={selectedEnvironment} />
				</TabsContent>
				<TabsContent value="scaling">
					<ScalingTab projectId={projectId} />
				</TabsContent>
				<TabsContent value="tasks">
					<TasksTab
						projectId={projectId}
						environments={environments}
						defaultEnvironmentId={selectedEnvironment?.id ?? null}
					/>
				</TabsContent>
				<TabsContent value="alerts">
					<AlertsTab projectId={projectId} />
				</TabsContent>
				<TabsContent value="observability">
					<ObservabilityTab
						projectId={projectId}
						environments={environments}
						defaultEnvironmentId={selectedEnvironment?.id ?? null}
					/>
				</TabsContent>
				<TabsContent value="logs">
					<LogsTab projectId={projectId} />
				</TabsContent>
				{showAccessTab && accessData && (
					<TabsContent value="access">
						<AccessTab projectId={projectId} access={accessData} environment={selectedEnvironment} />
					</TabsContent>
				)}
				<TabsContent value="settings">
					<ProjectSettingsTab projectId={projectId} />
				</TabsContent>
			</Tabs>
		</div>
	);
}
