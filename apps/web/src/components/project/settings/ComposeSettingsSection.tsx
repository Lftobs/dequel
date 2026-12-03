import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { AlertCircle, CheckCircle2, Globe, Layers, Network, Play, Plus, RefreshCw, Terminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as api from "../../../api/client";
import type { ComposeMode, Project } from "../../../types";
import { cn } from "../../../lib/utils";
import { Alert, AlertDescription } from "../../ui/alert";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../ui/card";
import { Input } from "../../ui/input";
import {
	type ComposeEnvPair,
	type ComposeServiceRow,
	ComposeServiceRouting,
	emptyEnvPair,
	envPairsToRecord,
	recordToEnvPairs,
} from "./ComposeServiceRouting";

const MAX_NETWORKS = 5;
const NETWORK_NAME_RE = /^[a-zA-Z0-9_.-]+$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

interface ComposeSettingsSectionProps {
	project: Project;
}

export function ComposeSettingsSection({ project }: ComposeSettingsSectionProps) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();

	const { data, isLoading, error } = useQuery({
		queryKey: ["project-compose", project.id],
		queryFn: () => api.getProjectCompose(project.id),
	});

	const [composeCode, setComposeCode] = useState("");
	const [primaryService, setPrimaryService] = useState("");
	const [primaryPort, setPrimaryPort] = useState("");
	const [composeMode, setComposeMode] = useState<ComposeMode>("managed");
	const [networks, setNetworks] = useState<string[]>([]);
	const [networkDraft, setNetworkDraft] = useState("");
	const [networkError, setNetworkError] = useState<string | null>(null);
	const [servicesList, setServicesList] = useState<ComposeServiceRow[]>([]);
	const [parseError, setParseError] = useState<string | null>(null);
	const [detectedServices, setDetectedServices] = useState<string[]>([]);
	const [saveSuccess, setSaveSuccess] = useState(false);

	const initializedFor = useRef<string | null>(null);
	useEffect(() => {
		if (data && initializedFor.current !== project.id) {
			initializedFor.current = project.id;
			setComposeCode(data.compose || "");
			setPrimaryService(data.composeService || (project as any).composeService || "");
			setPrimaryPort(
				data.composePort
					? String(data.composePort)
					: (project as any).composePort
						? String((project as any).composePort)
						: "",
			);
			setComposeMode(data.composeMode ?? (project as any).composeMode ?? "managed");
			setNetworks(data.composeNetworks ?? (project as any).composeNetworks ?? []);

			const rawServices = data.composeServices ?? (project as any).composeServices;
			if (rawServices) {
				try {
					const parsed = typeof rawServices === "string" ? JSON.parse(rawServices) : rawServices;
					if (Array.isArray(parsed) && parsed.length > 0) {
						setServicesList(
							parsed.map((row: any) => ({
								id: String(row.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
								serviceName: String(row.serviceName ?? ""),
								port: row.port !== undefined && row.port !== null ? String(row.port) : "",
								subdomain: String(row.subdomain ?? ""),
								env: recordToEnvPairs(row.env),
							})),
						);
						return;
					}
				} catch {}
			}
			const entryService = data.composeService || (project as any).composeService || "";
			setServicesList([
				{
					id: "1",
					serviceName: entryService,
					port: data.composePort ? String(data.composePort) : "",
					subdomain: "",
					env: [],
				},
			]);
		}
	}, [data, project]);

	useEffect(() => {
		if (!composeCode) return;
		try {
			const lines = composeCode.split("\n");
			let inServices = false;
			const found: string[] = [];
			for (const line of lines) {
				const trimmed = line.trimEnd();
				if (/^services:\s*$/.test(trimmed)) {
					inServices = true;
					continue;
				}
				if (inServices) {
					if (/^[a-zA-Z0-9_-]+:\s*$/.test(trimmed)) {
						inServices = false;
						continue;
					}
					const match = trimmed.match(/^ {2}([a-zA-Z0-9_-]+):\s*$/);
					if (match?.[1]) {
						found.push(match[1]);
					}
				}
			}
			setDetectedServices(found);
			setParseError(null);
		} catch (err) {
			setParseError(err instanceof Error ? err.message : "Error parsing compose");
		}
	}, [composeCode]);

	const updateMutation = useMutation({
		mutationFn: (payload: {
			compose: string;
			composeService?: string;
			composePort?: number;
			composeServices?: any[];
			composeMode: ComposeMode;
			composeNetworks: string[];
		}) => api.updateProjectCompose(project.id, payload),
		onSuccess: (res) => {
			setSaveSuccess(true);
			queryClient.invalidateQueries({ queryKey: ["project-compose", project.id] });
			queryClient.invalidateQueries({ queryKey: ["project", project.id] });
			queryClient.invalidateQueries({ queryKey: ["deployments", project.id] });
			setTimeout(() => setSaveSuccess(false), 3000);

			if (res?.deployment?.id) {
				navigate({
					to: "/project/$projectId/deployments/$deploymentId",
					params: { projectId: project.id, deploymentId: res.deployment.id },
				});
			}
		},
	});

	const addNetwork = () => {
		const name = networkDraft.trim();
		setNetworkError(null);
		if (!name) return;
		if (!NETWORK_NAME_RE.test(name)) {
			setNetworkError("Network names may only contain letters, digits, dots, dashes, and underscores");
			return;
		}
		if (networks.includes(name)) {
			setNetworkDraft("");
			return;
		}
		if (networks.length >= MAX_NETWORKS) {
			setNetworkError(`At most ${MAX_NETWORKS} external networks`);
			return;
		}
		setNetworks((prev) => [...prev, name]);
		setNetworkDraft("");
	};

	const handleSave = () => {
		if (composeMode === "managed") {
			for (const row of servicesList) {
				for (const pair of row.env) {
					if (pair.key.trim() && !ENV_KEY_RE.test(pair.key.trim())) {
						setParseError(
							`Environment variable name "${pair.key.trim()}" must start with a letter or underscore and use letters, digits, or underscores`,
						);
						return;
					}
				}
			}
		}
		setParseError(null);
		const targetService = primaryService.trim() || detectedServices[0] || undefined;
		const targetPort = primaryPort.trim() ? Number(primaryPort) : undefined;
		updateMutation.mutate({
			compose: composeCode,
			composeService: targetService,
			composePort: targetPort,
			composeServices:
				composeMode === "managed"
					? servicesList.map((row) => ({
							serviceName: row.serviceName,
							port: row.port.trim() ? Number(row.port) : undefined,
							subdomain: row.subdomain.trim() || undefined,
							env: envPairsToRecord(row.env),
						}))
					: undefined,
			composeMode,
			composeNetworks: networks,
		});
	};

	const addRow = () => {
		setServicesList((prev) => [
			...prev,
			{ id: `${Date.now()}-${prev.length}`, serviceName: "", port: "", subdomain: "", env: [] },
		]);
	};

	const removeRow = (id: string) => {
		if (servicesList.length <= 1) return;
		setServicesList((prev) => prev.filter((r) => r.id !== id));
	};

	const updateRow = (id: string, field: keyof Omit<ComposeServiceRow, "env">, val: string) => {
		setServicesList((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: val } : r)));
	};

	const addEnv = (rowId: string) => {
		setServicesList((prev) => prev.map((r) => (r.id === rowId ? { ...r, env: [...r.env, emptyEnvPair()] } : r)));
	};

	const removeEnv = (rowId: string, pairId: string) => {
		setServicesList((prev) =>
			prev.map((r) => (r.id === rowId ? { ...r, env: r.env.filter((p) => p.id !== pairId) } : r)),
		);
	};

	const updateEnv = (rowId: string, pairId: string, field: keyof Omit<ComposeEnvPair, "id">, val: string) => {
		setServicesList((prev) =>
			prev.map((r) =>
				r.id === rowId ? { ...r, env: r.env.map((p) => (p.id === pairId ? { ...p, [field]: val } : p)) } : r,
			),
		);
	};

	if (isLoading) {
		return (
			<Card className="bg-[#0c0c0e]/60 border-[#222227] rounded-xl p-8 text-center text-xs text-zinc-500">
				Loading compose stack configuration...
			</Card>
		);
	}

	if (error) {
		return (
			<Alert variant="destructive" className="bg-rose-500/10 border-rose-500/20 text-rose-300">
				<AlertCircle className="h-4 w-4" />
				<AlertDescription>Failed to load Docker Compose configuration</AlertDescription>
			</Alert>
		);
	}

	const modes: { key: ComposeMode; title: string; hint: string }[] = [
		{ key: "managed", title: "Managed", hint: "Dequel maps ports, injects env vars, and manages domains" },
		{ key: "raw", title: "Raw", hint: "Deploy the file verbatim with no Dequel overrides" },
	];

	return (
		<div className="space-y-6">
			<Card className="bg-[#0c0c0e]/60 border-[#222227] rounded-xl overflow-hidden">
				<CardHeader className="p-6 pb-4 border-b border-[#222227]">
					<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
						<div>
							<CardTitle className="text-base text-zinc-200 flex items-center gap-2">
								<Layers className="h-4 w-4 text-orange-500" /> Docker Compose Stack
							</CardTitle>
							<CardDescription className="text-xs text-zinc-400 mt-1">
								View and modify your stack definition. Saving will bundle the compose file and trigger a redeploy.
							</CardDescription>
						</div>
						<div className="flex items-center gap-2">
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => {
									setComposeCode(data?.compose || "");
									setNetworks(data?.composeNetworks ?? []);
									setComposeMode(data?.composeMode ?? "managed");
								}}
								className="h-8 text-xs border-[#222227] bg-[#141418] hover:bg-[#1a1a20] text-zinc-300"
							>
								<RefreshCw className="h-3.5 w-3.5 mr-1" /> Revert
							</Button>
							<Button
								type="button"
								size="sm"
								disabled={updateMutation.isPending || !!parseError}
								onClick={handleSave}
								className="h-8 text-xs font-semibold bg-orange-500 hover:bg-orange-600 text-white gap-1.5"
							>
								<Play className="h-3.5 w-3.5" />
								{updateMutation.isPending ? "Deploying..." : "Save & Redeploy"}
							</Button>
						</div>
					</div>

					{updateMutation.error && (
						<Alert variant="destructive" className="bg-rose-500/10 border-rose-500/20 text-rose-300">
							<AlertCircle className="h-4 w-4" />
							<AlertDescription className="text-xs">
								{updateMutation.error instanceof Error
									? updateMutation.error.message
									: "Failed to save and redeploy compose"}
							</AlertDescription>
						</Alert>
					)}

					{detectedServices.length > 0 && (
						<div className="flex items-center gap-2 pt-3 flex-wrap">
							<span className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
								Detected Services:
							</span>
							{detectedServices.map((svc) => (
								<Badge
									key={svc}
									variant="secondary"
									className="bg-orange-500/10 text-orange-400 border border-orange-500/20 text-[11px] font-mono px-2 py-0.5"
								>
									{svc}
								</Badge>
							))}
						</div>
					)}
				</CardHeader>

				<CardContent className="p-6 space-y-4">
					{saveSuccess && (
						<Alert className="bg-emerald-500/10 border-emerald-500/20 text-emerald-300">
							<CheckCircle2 className="h-4 w-4 text-emerald-400" />
							<AlertDescription>Compose configuration updated and deployment queued!</AlertDescription>
						</Alert>
					)}

					{parseError && (
						<Alert variant="destructive" className="bg-rose-500/10 border-rose-500/20 text-rose-300">
							<AlertCircle className="h-4 w-4" />
							<AlertDescription className="font-mono text-xs">{parseError}</AlertDescription>
						</Alert>
					)}

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						{modes.map((mode) => (
							<button
								key={mode.key}
								type="button"
								onClick={() => setComposeMode(mode.key)}
								aria-pressed={composeMode === mode.key}
								className={cn(
									"flex flex-col items-start gap-1.5 p-3.5 rounded-xl border text-left transition-all select-none active:scale-[0.98]",
									composeMode === mode.key
										? "border-orange-500/30 bg-orange-500/5 text-zinc-200"
										: "border-[#222227] bg-[#141418] hover:bg-[#1a1a20] text-zinc-400",
								)}
							>
								<div className="flex items-center gap-1.5 font-bold text-xs text-zinc-200">
									{mode.key === "managed" ? (
										<Globe className="h-4 w-4 text-orange-500" />
									) : (
										<Terminal className="h-4 w-4 text-orange-500" />
									)}
									{mode.title}
								</div>
								<span className="text-[10px] text-zinc-500 leading-relaxed">{mode.hint}</span>
							</button>
						))}
					</div>

					{composeMode === "raw" && (
						<Alert className="bg-amber-500/10 border-amber-500/20 text-amber-300">
							<AlertCircle className="h-4 w-4 text-amber-400" />
							<AlertDescription className="text-xs">
								Raw mode: Dequel will not manage ports, env vars, or domains for this stack. The compose file is the
								contract; project-wide and per-service environment settings below are ignored on deploy.
							</AlertDescription>
						</Alert>
					)}

					<div className="space-y-1.5">
						<div className="flex items-center justify-between">
							<label htmlFor="compose-editor" className="text-xs font-bold text-zinc-300">
								docker-compose.yml
							</label>
							<span className="text-[11px] text-zinc-500 font-mono">YAML syntax</span>
						</div>
						<textarea
							id="compose-editor"
							rows={18}
							value={composeCode}
							onChange={(e) => setComposeCode(e.target.value)}
							className="w-full font-mono text-xs p-3.5 bg-[#08080a] text-zinc-200 border border-[#222227] rounded-xl focus:outline-none focus:border-orange-500/50 resize-y leading-relaxed"
							placeholder="version: '3.8'&#10;&#10;services:&#10;  web:&#10;    image: node:20-alpine&#10;    ports:&#10;      - '3000:3000'"
						/>
					</div>
				</CardContent>
			</Card>

			<Card className="bg-[#0c0c0e]/60 border-[#222227] rounded-xl overflow-hidden">
				<CardHeader className="p-6 pb-4 border-b border-[#222227]">
					<CardTitle className="text-base text-zinc-200 flex items-center gap-2">
						<Network className="h-4 w-4 text-orange-500" /> External Networks
					</CardTitle>
					<CardDescription className="text-xs text-zinc-400">
						Attach the stack to existing Docker networks on the deployment node (up to {MAX_NETWORKS}). They must exist
						on the node; in raw mode the compose file must declare them under{" "}
						<code className="font-mono text-[10px] text-zinc-300">networks: with external: true</code>.
					</CardDescription>
				</CardHeader>
				<CardContent className="p-6 space-y-3">
					{networks.length > 0 && (
						<div className="flex flex-wrap gap-2">
							{networks.map((name) => (
								<Badge
									key={name}
									variant="secondary"
									className="bg-orange-500/10 text-orange-400 border border-orange-500/20 text-[11px] font-mono px-2 py-1 gap-1"
								>
									{name}
									<button
										type="button"
										aria-label={`Remove network ${name}`}
										onClick={() => setNetworks((prev) => prev.filter((n) => n !== name))}
										className="hover:text-rose-400 transition-colors"
									>
										<X className="h-3 w-3" />
									</button>
								</Badge>
							))}
						</div>
					)}
					<div className="flex gap-2">
						<Input
							id="compose-network-input"
							placeholder="e.g. legacy_net or shared_proxy"
							value={networkDraft}
							onChange={(e) => setNetworkDraft(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									e.preventDefault();
									addNetwork();
								}
							}}
							className="bg-[#0c0c0e] border-[#222227] text-zinc-200 text-xs h-9 font-mono focus:border-orange-500 flex-1"
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={addNetwork}
							disabled={networks.length >= MAX_NETWORKS}
							className="h-9 px-3 text-xs border-[#222227] bg-[#141418] hover:bg-[#1a1a20] text-zinc-300"
						>
							<Plus className="h-3.5 w-3.5 mr-1 text-orange-500" /> Add
						</Button>
					</div>
					{networkError && <p className="text-[11px] text-rose-400">{networkError}</p>}
				</CardContent>
			</Card>

			{composeMode === "managed" && (
				<ComposeServiceRouting
					servicesList={servicesList}
					onAddRow={addRow}
					onRemoveRow={removeRow}
					onUpdateRow={updateRow}
					onAddEnv={addEnv}
					onRemoveEnv={removeEnv}
					onUpdateEnv={updateEnv}
				/>
			)}
		</div>
	);
}
