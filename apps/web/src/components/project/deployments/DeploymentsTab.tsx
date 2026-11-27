import { useNavigate } from "@tanstack/react-router";
import { Layers, Play, Rocket, Webhook } from "lucide-react";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { getRepoHooks, registerRepoHook, removeRepoHook } from "../../../api/client";
import {
	useCancelDeployment,
	useCreateDeployment,
	useDeleteDeployment,
	useDeployments,
	useRedeployDeployment,
	useRollbackDeployment,
} from "../../../hooks/useDeployments";
import { useProject } from "../../../hooks/useProjects";
import type { Environment } from "../../../types";
import { cn } from "../../../lib/utils";
import { Button } from "../../ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../ui/card";
import { Input } from "../../ui/input";
import { ClearCacheToggle } from "./clear-cache-toggle";
import { DeploymentHistory } from "./deployment-history";
import { ManualDeployDialog } from "./manual-deploy-dialog";
import { SwitchToGitCard } from "./SwitchToGitCard";

const PAGE_SIZE = 5;

interface DeploymentsTabProps {
	projectId: string;
	environment: Environment | null;
}

export function DeploymentsTab({ projectId, environment }: DeploymentsTabProps) {
	const navigate = useNavigate();
	const { data: project } = useProject(projectId);
	const [page, setPage] = useState(0);
	const { data, isLoading } = useDeployments(projectId, page, PAGE_SIZE);
	const deployments = data?.items ?? [];
	const environmentId = environment?.id ?? null;
	const envSlug = environment?.slug ?? "production";
	const visibleDeployments = environment
		? deployments.filter(
				(d) => d.environmentId === environment.id || (!d.environmentId && environment.slug === "production"),
			)
		: deployments;
	const totalDeployments = data?.total ?? 0;
	const totalPages = Math.max(1, Math.ceil(totalDeployments / PAGE_SIZE));
	const createDeployment = useCreateDeployment();
	const rollback = useRollbackDeployment();
	const redeploy = useRedeployDeployment();
	const cancel = useCancelDeployment();
	const deleteDep = useDeleteDeployment();
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [sourceType, setSourceType] = useState<"git" | "upload" | "compose" | "image">("git");
	const [gitUrl, setGitUrl] = useState("");
	const [branch, setBranch] = useState("");
	const [showGitSwitch, setShowGitSwitch] = useState(false);
	const [switchGitUrl, setSwitchGitUrl] = useState("");
	const [switchBranch, setSwitchBranch] = useState("");
	const [clearCache, setClearCache] = useState(false);
	const [isAutoDeploying, setIsAutoDeploying] = useState(false);
	const autoDeployedRef = useRef(false);

	const [webhookActive, setWebhookActive] = useState(false);
	const [webhookLoading, setWebhookLoading] = useState(false);
	const [webhookChecked, setWebhookChecked] = useState(false);
	const [webhookError, setWebhookError] = useState<string | null>(null);
	const [showManualDeployDialog, setShowManualDeployDialog] = useState(false);

	useEffect(() => {
		if (!project?.repoUrl) return;
		const parseRepo = (url: string): { owner: string; repo: string } | null => {
			const match = url.replace(/\.git$/, "").match(/github\.com\/([^/]+)\/([^/]+)/);
			return match ? { owner: match[1], repo: match[2] } : null;
		};
		const repo = parseRepo(project.repoUrl);
		if (!repo) return;
		setWebhookChecked(false);
		let cancelled = false;
		getRepoHooks(repo.owner, repo.repo)
			.then((hooks) => {
				if (!cancelled) {
					const expectedUrl = `${window.location.origin}/api/github/webhook`;
					setWebhookActive(hooks.some((h) => h.url === expectedUrl));
				}
			})
			.catch(() => {
				if (!cancelled) setWebhookActive(false);
			})
			.finally(() => {
				if (!cancelled) setWebhookChecked(true);
			});
		return () => {
			cancelled = true;
		};
	}, [project?.repoUrl]);

	const toggleWebhook = async () => {
		if (!project?.repoUrl) return;
		const match = project.repoUrl.replace(/\.git$/, "").match(/github\.com\/([^/]+)\/([^/]+)/);
		if (!match) return;
		const [, owner, repo] = match;
		setWebhookLoading(true);
		setWebhookError(null);
		try {
			if (webhookActive) {
				await removeRepoHook(owner, repo);
				setWebhookActive(false);
			} else {
				await registerRepoHook(owner, repo);
				setWebhookActive(true);
			}
		} catch (err) {
			const message = err instanceof Error ? err.message : "Failed to update webhook";
			setWebhookError(
				message.includes("Not authenticated")
					? "GitHub session expired. Reconnect GitHub in Settings, then try again."
					: message,
			);
		} finally {
			setWebhookLoading(false);
		}
	};

	useEffect(() => {
		if (!project) return;
		const defaultBranch = environment?.branch ?? project.repoBranch ?? "";
		setGitUrl(project.repoUrl ?? "");
		setBranch(defaultBranch);
		setSourceType(project.sourceType === "image" ? "image" : project.repoUrl ? "git" : "upload");
		setSwitchGitUrl(project.repoUrl ?? "");
		setSwitchBranch(defaultBranch);
	}, [project?.repoUrl, project?.repoBranch, project, environment?.branch, environment?.id]);

	useEffect(() => {
		if (autoDeployedRef.current || isLoading || totalDeployments > 0 || !project?.repoUrl) return;
		autoDeployedRef.current = true;
		const form = new FormData();
		form.set("sourceType", "git");
		form.set("projectId", projectId);
		form.set("gitUrl", project.repoUrl);
		if (environmentId) form.set("environmentId", environmentId);
		const autoBranch = environment?.branch ?? project.repoBranch;
		if (autoBranch) form.set("branch", autoBranch);
		setIsAutoDeploying(true);
		createDeployment.mutateAsync(form).finally(() => setIsAutoDeploying(false));
	}, [
		totalDeployments,
		project?.repoUrl,
		project?.repoBranch,
		projectId,
		createDeployment,
		isLoading,
		environmentId,
		environment?.branch,
	]);

	const canEditSource = totalDeployments === 0;
	const canUpdateDeployment = sourceType === "upload" || sourceType === "compose";

	const handleDeploy = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!canUpdateDeployment || isAutoDeploying) return;
		const form = new FormData();
		form.set("sourceType", sourceType);
		if (projectId) form.set("projectId", projectId);
		if (environmentId) form.set("environmentId", environmentId);
		if (clearCache) form.set("clearCache", "true");
		if (branch) form.set("branch", branch);
		if ((sourceType as string) === "git") {
			if (!gitUrl.trim()) return;
			form.set("gitUrl", gitUrl.trim());
		} else {
			const fileInput = (e.target as HTMLFormElement).querySelector('input[type="file"]') as HTMLInputElement;
			if (!fileInput?.files?.[0]) return;
			form.set("archive", fileInput.files[0]);
		}
		await createDeployment.mutateAsync(form);
		setGitUrl("");
		setBranch(environment?.branch ?? "");
		setClearCache(false);
		setSourceType("git");
	};

	const handleDeployImage = async () => {
		const form = new FormData();
		form.set("sourceType", "image");
		form.set("projectId", projectId);
		if (environmentId) form.set("environmentId", environmentId);
		await createDeployment.mutateAsync(form);
	};

	const handleSwitchToGit = async () => {
		if (!switchGitUrl.trim()) return;
		const form = new FormData();
		form.set("sourceType", "git");
		form.set("projectId", projectId);
		if (environmentId) form.set("environmentId", environmentId);
		form.set("gitUrl", switchGitUrl.trim());
		if (switchBranch.trim()) form.set("branch", switchBranch.trim());
		await createDeployment.mutateAsync(form);
		setGitUrl(switchGitUrl.trim());
		setBranch(switchBranch.trim());
		setSourceType("git");
		setShowGitSwitch(false);
	};

	const handleManualDeploy = async (form: FormData) => {
		form.set("sourceType", "git");
		if (projectId) form.set("projectId", projectId);
		if (environmentId) form.set("environmentId", environmentId);
		await createDeployment.mutateAsync(form);
	};

	return (
		<div className="space-y-4">
			<Card>
				<CardHeader className="pb-3">
					<CardTitle className="text-base flex items-center gap-2">
						<Rocket className="h-4 w-4" />
						Deployment
					</CardTitle>
				</CardHeader>
				<CardContent>
					{totalDeployments > 0 && sourceType !== "git" && (
						<div className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground mb-3">
							<span>New deployments are created when you upload or use compose. Git redeploys on branch updates.</span>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => setShowGitSwitch(true)}
								disabled={isAutoDeploying}
							>
								Switch to Git
							</Button>
						</div>
					)}

					{project?.sourceType === "image" ? (
						<div className="space-y-4">
							<div className="p-4 rounded-lg bg-[#141417]/50 border border-[#222227] space-y-3">
								<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
									<div className="space-y-1 min-w-0">
										<div className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
											Container Image
										</div>
										<div className="text-sm font-mono text-zinc-200 break-all">
											{project.imageRef || "No image configured"}
										</div>
										<div className="text-xs text-muted-foreground">
											Pull policy: <span className="font-mono text-zinc-300">{project.imagePullPolicy}</span>
										</div>
									</div>
									<Button
										type="button"
										onClick={() => navigate({ search: { tab: "settings", section: "build", env: envSlug } as any })}
										variant="outline"
										size="sm"
										className="w-full sm:w-auto border-[#33333b] text-zinc-300"
									>
										<Layers className="h-3.5 w-3.5 mr-1.5" /> Edit Image
									</Button>
								</div>
								<div className="flex flex-col sm:flex-row gap-2 pt-2">
									<Button
										type="button"
										onClick={handleDeployImage}
										disabled={createDeployment.isPending || !project.imageRef}
										className="w-full sm:w-auto bg-amber-600 hover:bg-amber-700 text-white font-medium"
									>
										{createDeployment.isPending ? (
											"Deploying..."
										) : (
											<>
												<Play className="mr-1.5 h-4 w-4 fill-current" /> Deploy Image
											</>
										)}
									</Button>
								</div>
								<p className="text-[11px] text-muted-foreground">
									Pulls the image reference from project settings and replaces the running container.
								</p>
							</div>
						</div>
					) : project?.buildType === "compose" && !project?.repoUrl ? (
						<div className="space-y-4">
							<div className="p-4 rounded-lg bg-[#141417]/50 border border-[#222227] space-y-3">
								<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
									<div className="space-y-1 min-w-0">
										<div className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
											Docker Compose Stack
										</div>
										<div className="text-sm text-zinc-200">
											Primary Service:{" "}
											<span className="font-mono text-primary font-semibold">
												{(project as any).composeService || "auto-detect"}
											</span>
											{(project as any).composePort && (
												<span className="text-xs text-muted-foreground ml-2 font-mono">
													(:{(project as any).composePort})
												</span>
											)}
										</div>
										<div className="text-xs text-muted-foreground">
											Update and manage services, ports, and docker-compose.yml configuration in Project Settings.
										</div>
									</div>
									<Button
										type="button"
										onClick={() => navigate({ search: { tab: "settings", section: "compose", env: envSlug } as any })}
										className="w-full sm:w-auto bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-xs h-8 px-4 rounded-lg shadow-md flex items-center justify-center gap-1.5 shrink-0"
									>
										<Layers className="h-3.5 w-3.5" /> Manage Compose
									</Button>
								</div>
							</div>
						</div>
					) : sourceType === "git" ? (
						<div className="space-y-4">
							<div className="p-4 rounded-lg bg-[#141417]/50 border border-[#222227] space-y-3">
								<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
									<div className="space-y-1 min-w-0">
										<div className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
											Repository URL
										</div>
										<div className="text-sm font-mono text-zinc-200 break-all">
											{project?.repoUrl || "No repository configured"}
										</div>
									</div>
									<div className="text-left sm:text-right space-y-1 shrink-0">
										<div className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Branch</div>
										<div
											title={environment?.branch ? `Branch override from ${environment.name}` : undefined}
											className={cn(
												"text-xs px-2 py-1 rounded font-mono inline-block border",
												environment?.branch
													? "bg-amber-500/10 border-amber-500/30 text-amber-300"
													: "bg-[#1a1a20] border-[#33333b] text-zinc-300",
											)}
										>
											{(environment?.branch ?? project?.repoBranch) || "main"}
										</div>
									</div>
								</div>
								{webhookError && <p className="text-xs text-red-400">{webhookError}</p>}
								<div className="pt-2 flex flex-col sm:flex-row justify-end gap-2">
									{webhookChecked && (
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={toggleWebhook}
											disabled={webhookLoading}
											className={
												webhookActive
													? "w-full sm:w-auto border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20"
													: "w-full sm:w-auto border-zinc-700 text-zinc-400 hover:border-zinc-600"
											}
										>
											<Webhook className="h-3.5 w-3.5 mr-1.5 shrink-0" />
											{webhookLoading ? "Loading..." : webhookActive ? "Auto-deploy on" : "Enable auto-deploy"}
										</Button>
									)}
									<Button
										type="button"
										onClick={() => setShowManualDeployDialog(true)}
										className="w-full sm:w-auto bg-amber-600 hover:bg-amber-700 text-white font-medium flex items-center justify-center gap-2 shadow-lg shadow-amber-500/10"
									>
										<Play className="h-4 w-4 fill-current" /> Manual Deploy...
									</Button>
								</div>
							</div>
						</div>
					) : (
						<form onSubmit={handleDeploy} className="space-y-3">
							<div className="flex flex-wrap gap-2">
								{(["git", "upload", "compose"] as const).map((type) => (
									<Button
										key={type}
										type="button"
										variant={sourceType === type ? "default" : "outline"}
										size="sm"
										onClick={() => setSourceType(type)}
										disabled={!canEditSource && type !== sourceType}
									>
										{type === "git" ? "Git" : type === "upload" ? "Upload" : "Compose"}
									</Button>
								))}
							</div>
							<Input
								type="file"
								accept=".zip,.tar,.tar.gz,.tgz"
								className="file:mr-3 file:py-1 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-primary file:text-primary-foreground"
							/>
							<ClearCacheToggle checked={clearCache} onChange={setClearCache} id="clearCacheUpload" />
							<div className="flex flex-col sm:flex-row gap-2">
								<Button
									type="submit"
									disabled={createDeployment.isPending || !canUpdateDeployment || isAutoDeploying}
									className="w-full sm:w-auto"
								>
									{createDeployment.isPending || isAutoDeploying ? (
										"Deploying..."
									) : (
										<>
											<Play className="mr-1.5 h-4 w-4" /> Update
										</>
									)}
								</Button>
							</div>
							{!canEditSource && (
								<div className="text-xs text-muted-foreground">
									Source type locked after first deploy. Use Switch to Git to change source.
								</div>
							)}
						</form>
					)}
				</CardContent>
			</Card>

			{showGitSwitch && (
				<SwitchToGitCard
					switchGitUrl={switchGitUrl}
					setSwitchGitUrl={setSwitchGitUrl}
					switchBranch={switchBranch}
					setSwitchBranch={setSwitchBranch}
					onCancel={() => setShowGitSwitch(false)}
					onSwitch={handleSwitchToGit}
					isPending={createDeployment.isPending || isAutoDeploying}
				/>
			)}

			{totalDeployments > 0 && (
				<DeploymentHistory
					deployments={visibleDeployments}
					emptyMessage={environment ? `No deployments in ${environment.name} on this page` : undefined}
					page={page}
					totalPages={totalPages}
					totalDeployments={totalDeployments}
					projectName={project?.name}
					onPageChange={setPage}
					onSelect={setSelectedId}
					selectedId={selectedId}
					onRedeploy={(id) => redeploy.mutate(id)}
					onRollback={(id) => rollback.mutate(id)}
					onCancel={(id) => cancel.mutate(id)}
					onDelete={(id) => deleteDep.mutate(id)}
				/>
			)}

			<ManualDeployDialog
				open={showManualDeployDialog}
				onOpenChange={setShowManualDeployDialog}
				projectId={projectId}
				projectName={project?.name ?? ""}
				repoUrl={project?.repoUrl}
				repoBranch={environment?.branch ?? project?.repoBranch}
				isPending={createDeployment.isPending}
				onDeploy={handleManualDeploy}
			/>
		</div>
	);
}
