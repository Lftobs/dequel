import { useQuery } from "@tanstack/react-query";
import { Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import * as api from "../../../api/client";
import { useDeployments, useRedeployDeployment } from "../../../hooks/useDeployments";
import type { Environment, Mount } from "../../../types";
import { Button } from "../../ui/button";
import { CreateMountDialog } from "./CreateMountDialog";
import { MountBackupsDialog } from "./MountBackups";
import { MountsList } from "./MountsList";
import { SystemVolumes } from "./SystemVolumes";

interface StorageTabProps {
	projectId: string;
	environments: Environment[];
	defaultEnvironmentId: string | null;
}

export function StorageTab({ projectId, environments, defaultEnvironmentId }: StorageTabProps) {
	const [isAddOpen, setIsAddOpen] = useState(false);
	const [backupsMount, setBackupsMount] = useState<Mount | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [showRedeployPrompt, setShowRedeployPrompt] = useState(false);

	const { data: volumes = [], refetch: refetchVolumes } = useQuery({
		queryKey: ["volumes", projectId],
		queryFn: () => api.listVolumes(projectId),
	});

	const {
		data: mounts = [],
		refetch: refetchMounts,
		isFetching: mountsFetching,
	} = useQuery({
		queryKey: ["mounts", projectId],
		queryFn: () => api.listMounts(projectId),
	});

	const { data: deploymentsData } = useDeployments(projectId, 0, 5);
	const redeploy = useRedeployDeployment();
	const latestDeployment = deploymentsData?.items?.[0];

	const refreshAll = () => {
		refetchVolumes();
		refetchMounts();
		setShowRedeployPrompt(true);
	};

	return (
		<div className="space-y-6">
			{showRedeployPrompt && latestDeployment && (
				<div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 rounded-xl border border-amber-500/20 bg-amber-500/5 gap-3 animate-in fade-in-0 duration-200">
					<div className="flex items-start gap-3">
						<div className="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0 border border-amber-500/15">
							<RefreshCw className={`h-4 w-4 ${redeploy.isPending ? "animate-spin" : ""}`} />
						</div>
						<div>
							<h4 className="text-sm font-semibold text-foreground">Redeployment Required</h4>
							<p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
								Storage changed. Redeploy to mount the updated pathways into your container.
							</p>
						</div>
					</div>
					<div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
						<Button
							variant="ghost"
							size="sm"
							onClick={() => setShowRedeployPrompt(false)}
							className="text-xs h-8 px-3 rounded-lg hover:bg-secondary/40 text-muted-foreground hover:text-foreground"
							disabled={redeploy.isPending}
						>
							Dismiss
						</Button>
						<Button
							size="sm"
							onClick={async () => {
								try {
									await redeploy.mutateAsync(latestDeployment.id);
									setShowRedeployPrompt(false);
								} catch (err) {
									console.error("Failed to redeploy", err);
								}
							}}
							disabled={redeploy.isPending}
							className="bg-primary hover:bg-primary/95 text-primary-foreground font-semibold text-xs h-8 px-4 rounded-lg shadow-md hover:shadow-primary/10 transition-all flex items-center gap-1.5"
						>
							<RefreshCw className={`h-3.5 w-3.5 ${redeploy.isPending ? "animate-spin" : ""}`} />
							{redeploy.isPending ? "Redeploying..." : "Redeploy Now"}
						</Button>
					</div>
				</div>
			)}

			{notice && (
				<div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border bg-card/40">
					<p className="text-xs text-muted-foreground break-all">{notice}</p>
					<Button variant="ghost" size="sm" className="h-7 px-2 text-xs shrink-0" onClick={() => setNotice(null)}>
						Dismiss
					</Button>
				</div>
			)}

			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
				<div>
					<h2 className="text-lg font-semibold text-foreground">Storage</h2>
					<p className="text-sm text-muted-foreground">
						System data volumes and explicit mounts attached to this project.
					</p>
				</div>
				<Button
					onClick={() => setIsAddOpen(true)}
					className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold flex items-center justify-center gap-1.5 px-4 h-9 rounded-xl transition-all text-xs shadow-md w-full sm:w-auto"
				>
					<Plus className="h-4 w-4" /> Add Mount
				</Button>
			</div>

			<SystemVolumes volumes={volumes} />

			<div className="space-y-3">
				<div className="flex items-center justify-between gap-2">
					<h3 className="text-sm font-semibold text-foreground">Mounts</h3>
					<Button
						variant="ghost"
						size="sm"
						className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground rounded-lg"
						onClick={() => refetchMounts()}
					>
						<RefreshCw className={`h-3.5 w-3.5 ${mountsFetching ? "animate-spin" : ""}`} />
						Refresh
					</Button>
				</div>
				<MountsList mounts={mounts} onChanged={refreshAll} onBackups={setBackupsMount} />
			</div>

			<CreateMountDialog
				projectId={projectId}
				environments={environments}
				defaultEnvironmentId={defaultEnvironmentId}
				open={isAddOpen}
				onOpenChange={setIsAddOpen}
				onCreated={refreshAll}
			/>

			<MountBackupsDialog
				mount={backupsMount}
				onOpenChange={(open) => {
					if (!open) setBackupsMount(null);
				}}
				onNotice={setNotice}
			/>
		</div>
	);
}
