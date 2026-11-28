import { CheckCircle, FolderGit2, Save } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { useUpdateProject } from "../../../hooks/useProjects";
import type { GitCloneMode, Project } from "../../../types";
import { Button } from "../../ui/button";
import { Card, CardContent } from "../../ui/card";
import { GitControlsFields } from "../git/GitControlsFields";

interface GitSettingsSectionProps {
	project: Project;
}

export function GitSettingsSection({ project }: GitSettingsSectionProps) {
	const updateProjectMutation = useUpdateProject();

	const [cloneMode, setCloneMode] = useState<GitCloneMode>("shallow");
	const [submodules, setSubmodules] = useState(false);
	const [lfs, setLfs] = useState(false);
	const [watchPaths, setWatchPaths] = useState<string[]>([]);
	const [saveSuccess, setSaveSuccess] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		if (project) {
			setCloneMode(project.gitCloneMode || "shallow");
			setSubmodules(project.gitSubmodules);
			setLfs(project.gitLfs);
			setWatchPaths(project.watchPaths ?? []);
		}
	}, [project]);

	const handleSave = async (e: React.FormEvent) => {
		e.preventDefault();
		setError("");
		try {
			await updateProjectMutation.mutateAsync({
				id: project.id,
				gitCloneMode: cloneMode,
				gitSubmodules: submodules,
				gitLfs: lfs,
				watchPaths,
			});
			setSaveSuccess(true);
			setTimeout(() => setSaveSuccess(false), 3000);
		} catch (err: any) {
			setError(err.message || "Failed to save git settings");
		}
	};

	return (
		<Card className="bg-[#0c0c0e]/60 border-[#222227] rounded-xl overflow-hidden">
			<CardContent className="p-6">
				<form onSubmit={handleSave} className="space-y-6">
					<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-[#222227]">
						<div>
							<h3 className="text-zinc-200 font-bold text-base">Git</h3>
							<p className="text-zinc-500 text-xs mt-1">
								Clone depth, submodules, LFS objects, and push filtering by watched paths.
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

					{error && (
						<div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs">{error}</div>
					)}

					<div className="space-y-4">
						<div className="flex items-center gap-2">
							<FolderGit2 className="h-4 w-4 text-orange-500" />
							<h4 className="text-xs font-bold text-zinc-300 uppercase tracking-wider">Clone & Push Controls</h4>
						</div>
						<GitControlsFields
							idPrefix="git-settings"
							cloneMode={cloneMode}
							setCloneMode={setCloneMode}
							submodules={submodules}
							setSubmodules={setSubmodules}
							lfs={lfs}
							setLfs={setLfs}
							watchPaths={watchPaths}
							setWatchPaths={setWatchPaths}
						/>
					</div>
				</form>
			</CardContent>
		</Card>
	);
}
