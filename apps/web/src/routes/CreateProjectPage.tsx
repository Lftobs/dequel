import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, ArrowLeft, GitBranch, LayoutTemplate } from "lucide-react";
import { useEffect, useState } from "react";
import * as api from "../api/client";
import { getGithubIntegration } from "../api/client";
import { ApiError } from "../api/http";
import {
	BuildStrategySection,
	type BuildArgRow,
	type ComposeServiceRow,
} from "../components/project/create/BuildStrategySection";
import { CreationStatusOverlay } from "../components/project/create/CreationStatusOverlay";
import { DeploymentSummaryCard } from "../components/project/create/DeploymentSummaryCard";
import { DeploymentTargetSection, getDeploymentTargets } from "../components/project/create/DeploymentTargetSection";
import { EnvVarsSection, type StagedEnv } from "../components/project/create/EnvVarsSection";
import type { GitProviderValue } from "../components/project/create/GitAuthFields";
import { ProjectNameSection } from "../components/project/create/ProjectNameSection";
import { SourceSelectionSection } from "../components/project/create/SourceSelectionSection";
import { TemplateFlow } from "../components/templates/TemplateFlow";
import { Button } from "../components/ui/button";
import { useCreateProject } from "../hooks/useProjects";
import type { CreateProjectInput, Server as DequelServer, GitCloneMode, GithubRepo, ImagePullPolicy } from "../types";
import type { FrameworkPreset } from "../utils/presets";
import { slugifyProjectName } from "../utils/slugify";

export function CreateProjectPage() {
	const navigate = useNavigate();
	const createProject = useCreateProject();

	// Deployment servers
	const { data: servers = [] } = useQuery({
		queryKey: ["servers"],
		queryFn: () => api.listServers().catch(() => [] as DequelServer[]),
		staleTime: 30_000,
	});

	// Source State
	const [sourceType, setSourceType] = useState<"git" | "upload" | "image">("git");
	const [selectedRepo, setSelectedRepo] = useState<GithubRepo | null>(null);
	const [repoUrl, setRepoUrl] = useState("");
	const [repoBranch, setRepoBranch] = useState("");
	const [zipFile, setZipFile] = useState<File | null>(null);
	const [githubConnected, setGithubConnected] = useState(false);
	const [githubConfigured, setGithubConfigured] = useState(false);
	const [showManualGit, setShowManualGit] = useState(false);
	const [gitProvider, setGitProvider] = useState<GitProviderValue>("");
	const [gitToken, setGitToken] = useState("");
	const [gitCloneMode, setGitCloneMode] = useState<GitCloneMode>("shallow");
	const [gitSubmodules, setGitSubmodules] = useState(false);
	const [gitLfs, setGitLfs] = useState(false);
	const [watchPaths, setWatchPaths] = useState<string[]>([]);
	const [imageRef, setImageRef] = useState("");
	const [imagePullPolicy, setImagePullPolicy] = useState<ImagePullPolicy>("always");
	const [registryId, setRegistryId] = useState("");

	// Form State
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [serverId, setServerId] = useState("auto");

	// Build & Runtime Strategy State
	const [buildType, setBuildType] = useState<"railpack" | "dockerfile" | "compose">("railpack");
	const [dockerfilePath, setDockerfilePath] = useState("");
	const [dockerTarget, setDockerTarget] = useState("");
	const [projectType, setProjectType] = useState("web");
	const [selectedPresetId, setSelectedPresetId] = useState("");
	const [port, setPort] = useState("");
	const [sourceDir, setSourceDir] = useState("");
	const [buildCommand, setBuildCommand] = useState("");
	const [installCommand, setInstallCommand] = useState("");
	const [outputDir, setOutputDir] = useState("");
	const [startCommand, setStartCommand] = useState("");

	// Docker Compose Gateway Mapping
	const [composeServicesList, setComposeServicesList] = useState<ComposeServiceRow[]>([
		{ id: "1", serviceName: "", port: "", subdomain: "" },
	]);

	// Dockerfile Build Arguments
	const [buildArgRows, setBuildArgRows] = useState<BuildArgRow[]>([]);

	const addBuildArgRow = () => {
		setBuildArgRows((prev) => [...prev, { id: String(Date.now()), key: "", value: "" }]);
	};

	const removeBuildArgRow = (id: string) => {
		setBuildArgRows((prev) => prev.filter((item) => item.id !== id));
	};

	const updateBuildArgRow = (id: string, field: "key" | "value", value: string) => {
		setBuildArgRows((prev) => prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)));
	};

	const addComposeServiceRow = () => {
		setComposeServicesList((prev) => [...prev, { id: String(Date.now()), serviceName: "", port: "", subdomain: "" }]);
	};

	const removeComposeServiceRow = (id: string) => {
		if (composeServicesList.length <= 1) return;
		setComposeServicesList((prev) => prev.filter((item) => item.id !== id));
	};

	const updateComposeServiceRow = (id: string, field: "serviceName" | "port" | "subdomain", value: string) => {
		setComposeServicesList((prev) => prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)));
	};

	// Environment Variables State
	const [stagedEnvs, setStagedEnvs] = useState<StagedEnv[]>([]);
	const [stagedSharedVarIds, setStagedSharedVarIds] = useState<string[]>([]);
	const [mode, setMode] = useState<"template" | "custom">("template");

	// Status State
	const [submittingStatus, setSubmittingStatus] = useState<
		"idle" | "creating_project" | "creating_envs" | "done" | "error"
	>("idle");
	const [errorMessage, setErrorMessage] = useState("");
	const [errorStatus, setErrorStatus] = useState<number | null>(null);

	const clearError = () => {
		setErrorMessage("");
		setErrorStatus(null);
	};

	const updateName = (value: string) => {
		setName(value);
		if (errorMessage) clearError();
	};

	const updateRepoUrl = (value: string) => {
		setRepoUrl(value);
		if (errorMessage) clearError();
	};

	useEffect(() => {
		getGithubIntegration()
			.then((status) => {
				if ((status as any).configured) {
					setGithubConfigured(true);
					api
						.getGithubUser()
						.then(() => {
							setGithubConnected(true);
							setShowManualGit(false);
						})
						.catch(() => setShowManualGit(true));
				} else {
					setGithubConfigured(false);
					setShowManualGit(true);
				}
			})
			.catch(() => setShowManualGit(true));
	}, []);

	const handleSelectPreset = (preset: FrameworkPreset) => {
		setSelectedPresetId(preset.id);
		setProjectType(preset.projectType);
		setBuildCommand(preset.buildCommand || "");
		setInstallCommand(preset.installCommand || "");
		setStartCommand(preset.startCommand || "");
		setOutputDir(preset.outputDir || "");
		if (preset.defaultPort) setPort(preset.defaultPort);
	};

	const handleSelectRepo = (repo: GithubRepo | null) => {
		setSelectedRepo(repo);
		if (repo) {
			setRepoUrl(repo.cloneUrl);
			setRepoBranch(repo.defaultBranch);
			if (!name) {
				setName(slugifyProjectName(repo.name));
			}
		}
	};

	const handleRetry = () => {
		setSubmittingStatus("idle");
		clearError();
	};

	const navigateToDeployments = (projectId: string) =>
		navigate({ to: "/project/$projectId", params: { projectId }, search: { tab: "deployments", section: undefined } });

	const handleSubmit = async () => {
		clearError();

		if (!name.trim()) {
			setErrorMessage("Please enter a project name.");
			return;
		}

		if (sourceType === "git" && !repoUrl.trim()) {
			setErrorMessage("Please select a repository or enter a Git clone URL.");
			return;
		}

		if (sourceType === "image" && !imageRef.trim()) {
			setErrorMessage("Please enter a container image reference.");
			return;
		}

		if (sourceType === "upload" && !zipFile) {
			setErrorMessage("Please select a source ZIP archive.");
			return;
		}

		setSubmittingStatus("creating_project");

		let createdProjectId: string | null = null;
		try {
			let composeServicesPayload: string | undefined;
			if (buildType === "compose" && composeServicesList.length > 0) {
				const validServices = composeServicesList.filter((s) => s.serviceName.trim());
				if (validServices.length > 0) {
					composeServicesPayload = JSON.stringify(validServices);
				}
			}

			const projectPayload: CreateProjectInput = {
				name: name.trim(),
				description: description.trim() || undefined,
				serverId:
					serverId !== "auto" && getDeploymentTargets(servers).some((s) => s.id === serverId) ? serverId : undefined,
				sourceType,
				repoUrl: sourceType === "git" ? repoUrl : undefined,
				repoBranch: sourceType === "git" ? repoBranch.trim() || undefined : undefined,
				buildType: sourceType === "image" ? "railpack" : buildType,
				projectType,
				sourceDir: sourceType === "image" ? undefined : sourceDir.trim() || undefined,
				buildCommand: sourceType !== "image" && buildType === "railpack" ? buildCommand.trim() || undefined : undefined,
				installCommand:
					sourceType !== "image" && buildType === "railpack" ? installCommand.trim() || undefined : undefined,
				outputDir: sourceType !== "image" && buildType === "railpack" ? outputDir.trim() || undefined : undefined,
				startCommand: sourceType !== "image" && buildType === "railpack" ? startCommand.trim() || undefined : undefined,
				port: port ? Number(port) : undefined,
				composeServices: composeServicesPayload,
				gitProvider: sourceType === "git" && gitProvider ? gitProvider : undefined,
				gitToken: sourceType === "git" && gitToken.trim() ? gitToken.trim() : undefined,
				gitCloneMode: sourceType === "git" ? gitCloneMode : undefined,
				gitSubmodules: sourceType === "git" ? gitSubmodules : undefined,
				gitLfs: sourceType === "git" ? gitLfs : undefined,
				watchPaths: sourceType === "git" ? watchPaths : undefined,
				dockerfilePath: buildType === "dockerfile" ? dockerfilePath.trim() || undefined : undefined,
				dockerTarget: buildType === "dockerfile" ? dockerTarget.trim() || undefined : undefined,
				buildArgs:
					buildType === "dockerfile" && sourceType !== "image"
						? Object.fromEntries(buildArgRows.filter((row) => row.key.trim()).map((row) => [row.key.trim(), row.value]))
						: undefined,
				imageRef: sourceType === "image" ? imageRef.trim() : undefined,
				imagePullPolicy: sourceType === "image" ? imagePullPolicy : undefined,
				registryId: registryId || undefined,
			};

			const project = await createProject.mutateAsync(projectPayload);
			createdProjectId = project.id;

			if (stagedEnvs.length > 0) {
				setSubmittingStatus("creating_envs");
				let failedEnvKey = "";
				try {
					for (const env of stagedEnvs) {
						failedEnvKey = env.key;
						await api.setEnvVar(project.id, env.key, env.value, env.environment);
					}
				} catch (envErr: any) {
					try {
						await api.deleteProject(project.id);
					} catch {}
					setSubmittingStatus("error");
					setErrorMessage(
						`Failed to set environment variable "${failedEnvKey}": ${envErr.message || "Unknown error"}. Created project was cleaned up.`,
					);
					return;
				}
			}

			if (stagedSharedVarIds.length > 0) {
				await api.linkSharedEnvVars(project.id, stagedSharedVarIds);
			}

			if (sourceType === "upload" && zipFile) {
				const form = new FormData();
				form.set("sourceType", "upload");
				form.set("projectId", project.id);
				form.set("archive", zipFile);
				await api.createDeployment(form);
			}

			setSubmittingStatus("done");
			setTimeout(() => {
				navigate({
					to: "/project/$projectId",
					params: { projectId: project.id },
					search: { tab: "deployments", section: undefined },
				});
			}, 1000);
		} catch (err: unknown) {
			if (createdProjectId) {
				try {
					await api.deleteProject(createdProjectId);
				} catch {}
			}
			setSubmittingStatus("error");
			if (err instanceof ApiError) {
				setErrorStatus(err.status);
				setErrorMessage(err.message || "Failed to create project.");
			} else {
				setErrorMessage(err instanceof Error && err.message ? err.message : "Failed to create project.");
			}
		}
	};

	return (
		<div className="min-h-screen bg-[#070709] text-zinc-100 p-4 sm:p-8 max-w-6xl mx-auto space-y-8">
			{/* Top Bar Header */}
			<div className="flex items-center justify-between border-b border-[#181820] pb-6">
				<div>
					<Link
						to="/"
						className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 transition-colors mb-3"
					>
						<ArrowLeft className="h-3.5 w-3.5" />
						Back to Dashboard
					</Link>
					<h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">New Project</h1>
					<p className="text-xs sm:text-sm text-zinc-400 mt-1">
						Deploy from a one-click template, Git, or ZIP upload with automated routing, SSL, and scaling.
					</p>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:max-w-sm">
				<button
					type="button"
					onClick={() => setMode("template")}
					className={`flex items-center justify-center gap-2 h-11 rounded-xl border text-xs font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-orange-500/40 ${
						mode === "template"
							? "border-orange-500/60 bg-orange-500/10 text-white"
							: "border-[#1c1c21] bg-[#121215] text-zinc-400 hover:border-[#26262e] hover:text-zinc-100"
					}`}
				>
					<LayoutTemplate className="h-4 w-4" />
					From a template
				</button>
				<button
					type="button"
					onClick={() => setMode("custom")}
					className={`flex items-center justify-center gap-2 h-11 rounded-xl border text-xs font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-orange-500/40 ${
						mode === "custom"
							? "border-orange-500/60 bg-orange-500/10 text-white"
							: "border-[#1c1c21] bg-[#121215] text-zinc-400 hover:border-[#26262e] hover:text-zinc-100"
					}`}
				>
					<GitBranch className="h-4 w-4" />
					Git or ZIP upload
				</button>
			</div>

			{mode === "template" && <TemplateFlow onDeployed={navigateToDeployments} />}

			{mode === "custom" && (
				<div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
					{/* Left Column: Form Configuration */}
					<div className="lg:col-span-8 space-y-6">
						{/* Source Selection (Git Provider vs ZIP Upload) */}
						<SourceSelectionSection
							sourceType={sourceType}
							setSourceType={setSourceType}
							selectedRepo={selectedRepo}
							onSelectRepo={handleSelectRepo}
							repoUrl={repoUrl}
							setRepoUrl={updateRepoUrl}
							repoBranch={repoBranch}
							setRepoBranch={setRepoBranch}
							showManualGit={showManualGit}
							setShowManualGit={setShowManualGit}
							githubConnected={githubConnected}
							githubConfigured={githubConfigured}
							zipFile={zipFile}
							setZipFile={setZipFile}
							onConnectGithub={async () => {
								const res = await api.getGithubAuthUrl();
								window.location.href = res.url;
							}}
							onDisconnectGithub={() => {
								setGithubConnected(false);
								setSelectedRepo(null);
							}}
							gitProvider={gitProvider}
							setGitProvider={setGitProvider}
							gitToken={gitToken}
							setGitToken={setGitToken}
							gitCloneMode={gitCloneMode}
							setGitCloneMode={setGitCloneMode}
							gitSubmodules={gitSubmodules}
							setGitSubmodules={setGitSubmodules}
							gitLfs={gitLfs}
							setGitLfs={setGitLfs}
							watchPaths={watchPaths}
							setWatchPaths={setWatchPaths}
							imageRef={imageRef}
							setImageRef={setImageRef}
							imagePullPolicy={imagePullPolicy}
							setImagePullPolicy={setImagePullPolicy}
							registryId={registryId}
							setRegistryId={setRegistryId}
						/>

						{/* Project Details */}
						<ProjectNameSection
							name={name}
							setName={updateName}
							description={description}
							setDescription={setDescription}
						/>

						{/* Deployment Target */}
						<DeploymentTargetSection serverId={serverId} setServerId={setServerId} servers={servers} />

						{/* Build Strategy & Application Preset (with SVG logos) */}
						{sourceType !== "image" && (
							<BuildStrategySection
								buildType={buildType}
								setBuildType={setBuildType}
								dockerfilePath={dockerfilePath}
								setDockerfilePath={setDockerfilePath}
								dockerTarget={dockerTarget}
								setDockerTarget={setDockerTarget}
								projectType={projectType}
								setProjectType={setProjectType}
								selectedPresetId={selectedPresetId}
								onSelectPreset={handleSelectPreset}
								buildCommand={buildCommand}
								setBuildCommand={setBuildCommand}
								installCommand={installCommand}
								setInstallCommand={setInstallCommand}
								startCommand={startCommand}
								setStartCommand={setStartCommand}
								outputDir={outputDir}
								setOutputDir={setOutputDir}
								port={port}
								setPort={setPort}
								sourceDir={sourceDir}
								setSourceDir={setSourceDir}
								composeServicesList={composeServicesList}
								addComposeServiceRow={addComposeServiceRow}
								removeComposeServiceRow={removeComposeServiceRow}
								updateComposeServiceRow={updateComposeServiceRow}
								buildArgRows={buildArgRows}
								addBuildArgRow={addBuildArgRow}
								removeBuildArgRow={removeBuildArgRow}
								updateBuildArgRow={updateBuildArgRow}
							/>
						)}

						{/* Environment Variables (with File Upload, Key-Value builder, and Bulk paste) */}
						<EnvVarsSection
							stagedEnvs={stagedEnvs}
							setStagedEnvs={setStagedEnvs}
							stagedSharedVarIds={stagedSharedVarIds}
							setStagedSharedVarIds={setStagedSharedVarIds}
						/>

						{/* Error Message Display */}
						{errorMessage && (
							<div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs flex items-center gap-2">
								<AlertCircle className="h-4 w-4 shrink-0" />
								{errorStatus !== null && (
									<span className="shrink-0 rounded-md bg-red-500/15 border border-red-500/40 px-1.5 py-0.5 font-mono font-bold text-[11px]">
										HTTP {errorStatus}
									</span>
								)}
								<span>{errorMessage}</span>
							</div>
						)}
					</div>

					{/* Right Column: Live Summary Sidebar */}
					<div className="lg:col-span-4 space-y-4">
						<DeploymentSummaryCard
							name={name}
							sourceType={sourceType}
							buildType={buildType}
							projectType={projectType}
							port={port}
							composeServicesList={composeServicesList}
							envCount={stagedEnvs.length}
							submittingStatus={submittingStatus}
							canLaunch={!!name.trim()}
							onLaunch={handleSubmit}
						/>
					</div>
				</div>
			)}

			<CreationStatusOverlay
				submittingStatus={submittingStatus}
				errorMessage={errorMessage}
				hasEnvs={stagedEnvs.length > 0}
				onRetry={handleRetry}
			/>
		</div>
	);
}
