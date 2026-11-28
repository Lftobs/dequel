import { X } from "lucide-react";
import { useState } from "react";
import type { GitCloneMode } from "../../../types";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";

interface GitControlsFieldsProps {
	cloneMode: GitCloneMode;
	setCloneMode: (value: GitCloneMode) => void;
	submodules: boolean;
	setSubmodules: (value: boolean) => void;
	lfs: boolean;
	setLfs: (value: boolean) => void;
	watchPaths: string[];
	setWatchPaths: (value: string[]) => void;
	idPrefix?: string;
}

export function GitControlsFields({
	cloneMode,
	setCloneMode,
	submodules,
	setSubmodules,
	lfs,
	setLfs,
	watchPaths,
	setWatchPaths,
	idPrefix = "git",
}: GitControlsFieldsProps) {
	const [watchDraft, setWatchDraft] = useState("");

	const addWatchPath = () => {
		const value = watchDraft.trim().toLowerCase();
		if (!value || watchPaths.includes(value)) {
			setWatchDraft("");
			return;
		}
		setWatchPaths([...watchPaths, value].slice(0, 50));
		setWatchDraft("");
	};

	const removeWatchPath = (path: string) => {
		setWatchPaths(watchPaths.filter((entry) => entry !== path));
	};

	return (
		<div className="grid gap-3.5 sm:grid-cols-2 text-xs">
			<div className="grid gap-1.5">
				<label htmlFor={`${idPrefix}-clone-mode`} className="font-semibold text-zinc-400">
					Clone Depth
				</label>
				<select
					id={`${idPrefix}-clone-mode`}
					value={cloneMode}
					onChange={(e) => setCloneMode(e.target.value as GitCloneMode)}
					className="h-9 rounded-md border border-[#222227] bg-[#141418] px-3 text-xs text-zinc-200 focus:border-amber-500 focus:outline-none"
				>
					<option value="shallow">Shallow (last commit)</option>
					<option value="full">Full history</option>
				</select>
				<span className="text-[10px] text-zinc-500">
					Full history is required for release versioning from git tags.
				</span>
			</div>

			<div className="grid gap-3 content-start">
				<label className="flex items-start gap-3 cursor-pointer select-none">
					<input
						type="checkbox"
						checked={submodules}
						onChange={(e) => setSubmodules(e.target.checked)}
						className="mt-0.5 h-4 w-4 rounded border-[#333] bg-[#141418] accent-amber-500"
					/>
					<span>
						<span className="block text-xs font-semibold text-zinc-300">Clone Submodules</span>
						<span className="block text-[10px] text-zinc-500 mt-0.5">
							Fetches git submodules recursively during the build.
						</span>
					</span>
				</label>
				<label className="flex items-start gap-3 cursor-pointer select-none">
					<input
						type="checkbox"
						checked={lfs}
						onChange={(e) => setLfs(e.target.checked)}
						className="mt-0.5 h-4 w-4 rounded border-[#333] bg-[#141418] accent-amber-500"
					/>
					<span>
						<span className="block text-xs font-semibold text-zinc-300">Git LFS</span>
						<span className="block text-[10px] text-zinc-500 mt-0.5">
							Pulls large file objects after cloning. Requires git-lfs on the build host.
						</span>
					</span>
				</label>
			</div>

			<div className="sm:col-span-2 grid gap-1.5">
				<label htmlFor={`${idPrefix}-watch-input`} className="font-semibold text-zinc-400">
					Watch Paths
				</label>
				<div className="flex flex-col sm:flex-row gap-2">
					<Input
						id={`${idPrefix}-watch-input`}
						placeholder="e.g. /src/ or apps/api"
						className="bg-[#141418] border-[#222227] focus:border-amber-500 text-zinc-200 h-9 font-mono flex-1"
						value={watchDraft}
						onChange={(e) => setWatchDraft(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter") {
								e.preventDefault();
								addWatchPath();
							}
						}}
					/>
					<Button
						type="button"
						variant="outline"
						onClick={addWatchPath}
						className="border-[#222227] text-zinc-300 hover:bg-[#1a1a20] h-9 text-xs shrink-0"
					>
						Add Path
					</Button>
				</div>
				{watchPaths.length > 0 && (
					<div className="flex flex-wrap gap-1.5 pt-1">
						{watchPaths.map((path) => (
							<span
								key={path}
								className="inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-md bg-[#141418] border border-[#222227] font-mono text-[10px] text-zinc-300"
							>
								{path}
								<button
									type="button"
									aria-label={`Remove watch path ${path}`}
									onClick={() => removeWatchPath(path)}
									className="p-0.5 rounded text-zinc-500 hover:text-rose-400 transition-colors"
								>
									<X className="h-3 w-3" />
								</button>
							</span>
						))}
					</div>
				)}
				<span className="text-[10px] text-zinc-500 leading-normal">
					Deploys only when a pushed file starts with one of these paths (case-insensitive). Requires a GitHub push
					webhook payload; other deploy triggers always run. Leave empty to deploy on every push.
				</span>
			</div>
		</div>
	);
}
