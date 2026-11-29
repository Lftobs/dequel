import { CheckCircle, Save, SlidersHorizontal, X } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { useUpdateProject } from "../../../hooks/useProjects";
import type { BuildCachePolicy, Project } from "../../../types";
import { checkBuildArgKey, checkRunOptionToken } from "../../../utils/build-controls";
import { Button } from "../../ui/button";
import { Card, CardContent } from "../../ui/card";
import { Input } from "../../ui/input";

interface BuildArgRow {
	id: string;
	key: string;
	value: string;
}

interface BuildControlsSectionProps {
	project: Project;
}

const newRow = (): BuildArgRow => ({ id: String(Date.now() + Math.random()), key: "", value: "" });

export function BuildControlsSection({ project }: BuildControlsSectionProps) {
	const updateProjectMutation = useUpdateProject();

	const [buildArgRows, setBuildArgRows] = useState<BuildArgRow[]>([]);
	const [buildCachePolicy, setBuildCachePolicy] = useState<BuildCachePolicy>("default");
	const [addHosts, setAddHosts] = useState<string[]>([]);
	const [addHostDraft, setAddHostDraft] = useState("");
	const [runOptions, setRunOptions] = useState<string[]>([]);
	const [runOptionDraft, setRunOptionDraft] = useState("");
	const [runOptionError, setRunOptionError] = useState("");
	const [formError, setFormError] = useState("");
	const [saveSuccess, setSaveSuccess] = useState(false);

	const isDockerfile = project.buildType === "dockerfile";

	useEffect(() => {
		if (!project) return;
		setBuildArgRows(Object.entries(project.buildArgs ?? {}).map(([key, value]) => ({ id: key, key, value })));
		setBuildCachePolicy(project.buildCachePolicy ?? "default");
		setAddHosts(project.addHosts ?? []);
		setRunOptions(project.customRunOptions ?? []);
	}, [project]);

	const addBuildArgRow = () => setBuildArgRows((prev) => [...prev, newRow()]);

	const updateBuildArgRow = (id: string, field: "key" | "value", value: string) => {
		setBuildArgRows((prev) => prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
	};

	const removeBuildArgRow = (id: string) => {
		setBuildArgRows((prev) => (prev.length > 1 ? prev.filter((row) => row.id !== id) : prev));
	};

	const addHost = () => {
		const value = addHostDraft.trim();
		if (!value) return;
		if (!value.includes(":")) {
			setFormError("Host entries must be formatted as host:ip");
			return;
		}
		if (addHosts.includes(value)) {
			setAddHostDraft("");
			return;
		}
		setFormError("");
		setAddHosts([...addHosts, value].slice(0, 10));
		setAddHostDraft("");
	};

	const removeHost = (host: string) => setAddHosts(addHosts.filter((entry) => entry !== host));

	const addRunOption = () => {
		const token = runOptionDraft.trim();
		const error = checkRunOptionToken(token);
		if (error) {
			setRunOptionError(error);
			return;
		}
		setRunOptionError("");
		setRunOptions([...runOptions, token].slice(0, 20));
		setRunOptionDraft("");
	};

	const removeRunOption = (token: string) => setRunOptions(runOptions.filter((entry) => entry !== token));

	const handleSave = async (e: React.FormEvent) => {
		e.preventDefault();
		const buildArgs: Record<string, string> = {};
		for (const row of buildArgRows) {
			const key = row.key.trim();
			if (!key) continue;
			const keyError = checkBuildArgKey(key);
			if (keyError) {
				setFormError(`Build arg "${key}": ${keyError}`);
				return;
			}
			if (Object.keys(buildArgs).length >= 50) {
				setFormError("Build args accept at most 50 entries");
				return;
			}
			buildArgs[key] = row.value;
		}
		setFormError("");
		try {
			await updateProjectMutation.mutateAsync({
				id: project.id,
				buildArgs,
				buildCachePolicy,
				addHosts,
				customRunOptions: runOptions,
			});
			setSaveSuccess(true);
			setTimeout(() => setSaveSuccess(false), 3000);
		} catch (err: any) {
			setFormError(err?.message || "Failed to save build controls");
		}
	};

	return (
		<Card className="bg-[#0c0c0e]/60 border-[#222227] rounded-xl overflow-hidden">
			<CardContent className="p-6">
				<form onSubmit={handleSave} className="space-y-6">
					<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-[#222227]">
						<div>
							<h3 className="text-zinc-200 font-bold text-base flex items-center gap-2">
								<SlidersHorizontal className="h-4 w-4 text-orange-500" />
								Build Controls
							</h3>
							<p className="text-zinc-500 text-xs mt-1">
								Build arguments, cache policy, extra hosts, and custom run options.
							</p>
						</div>
						<div className="flex items-center gap-3">
							{saveSuccess && (
								<div className="flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
									<CheckCircle className="h-4 w-4 shrink-0" />
									Saved
								</div>
							)}
							<Button
								type="submit"
								disabled={updateProjectMutation.isPending}
								className="bg-orange-500 hover:bg-orange-600 disabled:bg-orange-500/50 text-white font-semibold text-xs h-9 px-4 rounded-lg flex items-center justify-center gap-1.5 transition-all shadow-md active:scale-95"
							>
								<Save className="h-3.5 w-3.5" />
								{updateProjectMutation.isPending ? "Saving..." : "Save"}
							</Button>
						</div>
					</div>

					{formError && (
						<div className="flex items-start gap-2.5 p-3 rounded-lg border border-rose-500/30 bg-rose-500/5 text-rose-300 text-xs leading-relaxed">
							{formError}
						</div>
					)}

					<div className="space-y-2.5">
						<span className="font-semibold text-xs text-zinc-400">Build Arguments</span>
						{!isDockerfile && (
							<p className="text-[10px] text-zinc-500 leading-normal">
								Applied on Dockerfile builds; Railpack builds read configuration from their own settings.
							</p>
						)}
						<div className="space-y-2">
							{buildArgRows.map((row) => (
								<div key={row.id} className="grid grid-cols-1 sm:grid-cols-[1fr_1.5fr_auto] gap-2">
									<Input
										aria-label="Build argument key"
										placeholder="KEY"
										className="bg-[#141418] border-[#222227] focus:border-orange-500 text-zinc-200 text-xs h-9 rounded-lg font-mono"
										value={row.key}
										onChange={(e) => updateBuildArgRow(row.id, "key", e.target.value)}
									/>
									<Input
										aria-label="Build argument value"
										placeholder="value"
										className="bg-[#141418] border-[#222227] focus:border-orange-500 text-zinc-200 text-xs h-9 rounded-lg font-mono"
										value={row.value}
										onChange={(e) => updateBuildArgRow(row.id, "value", e.target.value)}
									/>
									<Button
										type="button"
										onClick={() => removeBuildArgRow(row.id)}
										className="bg-[#141418] border border-[#222227] text-zinc-500 hover:text-rose-400 hover:border-rose-500/40 h-9 px-3 rounded-lg text-xs shrink-0"
									>
										Remove
									</Button>
								</div>
							))}
						</div>
						<Button
							type="button"
							onClick={addBuildArgRow}
							className="bg-[#141418] border border-[#222227] text-zinc-300 hover:text-zinc-100 h-9 px-4 rounded-lg text-xs"
						>
							Add Build Argument
						</Button>
						<p className="text-[10px] text-zinc-500 leading-normal">
							Passed as --build-arg on every Dockerfile build. SOURCE_COMMIT is always injected with the deployed commit
							sha.
						</p>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
						<div className="space-y-2">
							<label htmlFor="bld-cache-policy" className="font-semibold text-xs text-zinc-400">
								Build Cache Policy
							</label>
							<select
								id="bld-cache-policy"
								value={buildCachePolicy}
								onChange={(e) => setBuildCachePolicy(e.target.value as BuildCachePolicy)}
								className="h-9 w-full rounded-lg border border-[#222227] bg-[#141418] px-3 text-xs text-zinc-200 focus:border-orange-500 focus:outline-none"
							>
								<option value="default">Use layer cache</option>
								<option value="no-cache">Build without cache</option>
							</select>
							<p className="text-[10px] text-zinc-500 leading-normal">
								no-cache rebuilds every layer on each deployment. The deploy form still offers a one-off cache bypass.
							</p>
						</div>

						<div className="space-y-2">
							<label htmlFor="bld-add-host-input" className="font-semibold text-xs text-zinc-400">
								Extra Hosts
							</label>
							<div className="flex flex-col sm:flex-row gap-2">
								<Input
									id="bld-add-host-input"
									placeholder="hostname:10.0.0.1"
									className="bg-[#141418] border-[#222227] focus:border-orange-500 text-zinc-200 text-xs h-9 rounded-lg font-mono flex-1"
									value={addHostDraft}
									onChange={(e) => setAddHostDraft(e.target.value)}
									onKeyDown={(e) => {
										if (e.key === "Enter") {
											e.preventDefault();
											addHost();
										}
									}}
								/>
								<Button
									type="button"
									onClick={addHost}
									className="bg-[#141418] border border-[#222227] text-zinc-300 hover:text-zinc-100 h-9 px-4 rounded-lg text-xs shrink-0"
								>
									Add Host
								</Button>
							</div>
							{addHosts.length > 0 && (
								<div className="flex flex-wrap gap-1.5 pt-1">
									{addHosts.map((host) => (
										<span
											key={host}
											className="inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-md bg-[#141418] border border-[#222227] font-mono text-[10px] text-zinc-300"
										>
											{host}
											<button
												type="button"
												aria-label={`Remove host ${host}`}
												onClick={() => removeHost(host)}
												className="p-0.5 rounded text-zinc-500 hover:text-rose-400 transition-colors"
											>
												<X className="h-3 w-3" />
											</button>
										</span>
									))}
								</div>
							)}
							<p className="text-[10px] text-zinc-500 leading-normal">
								host:ip entries passed as --add-host on Dockerfile builds. IPv6 literals may be bracketed.
							</p>
						</div>
					</div>

					<div className="space-y-2">
						<label htmlFor="bld-run-option-input" className="font-semibold text-xs text-zinc-400">
							Custom Run Options
						</label>
						<div className="flex flex-col sm:flex-row gap-2">
							<Input
								id="bld-run-option-input"
								placeholder="e.g. --memory or 512m"
								className="bg-[#141418] border-[#222227] focus:border-orange-500 text-zinc-200 text-xs h-9 rounded-lg font-mono flex-1"
								value={runOptionDraft}
								onChange={(e) => setRunOptionDraft(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter") {
										e.preventDefault();
										addRunOption();
									}
								}}
							/>
							<Button
								type="button"
								onClick={addRunOption}
								className="bg-[#141418] border border-[#222227] text-zinc-300 hover:text-zinc-100 h-9 px-4 rounded-lg text-xs shrink-0"
							>
								Add Option
							</Button>
						</div>
						{runOptionError && <p className="text-[10px] text-rose-400 leading-normal">{runOptionError}</p>}
						{runOptions.length > 0 && (
							<div className="flex flex-wrap gap-1.5">
								{runOptions.map((token) => (
									<span
										key={token}
										className="inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-md bg-[#141418] border border-[#222227] font-mono text-[10px] text-zinc-300"
									>
										{token}
										<button
											type="button"
											aria-label={`Remove option ${token}`}
											onClick={() => removeRunOption(token)}
											className="p-0.5 rounded text-zinc-500 hover:text-rose-400 transition-colors"
										>
											<X className="h-3 w-3" />
										</button>
									</span>
								))}
							</div>
						)}
						<p className="text-[10px] text-zinc-500 leading-normal">
							Appended after the platform flags when the container starts. Volumes, ports, network, restart, naming, and
							privileged flags are rejected; memory, cpu, label, env-file, ulimit, shm-size, and workdir options are
							allowed. Unknown flags are rejected with an error.
						</p>
					</div>
				</form>
			</CardContent>
		</Card>
	);
}
