import { Download, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import * as api from "../../../api/client";
import type { Mount, MountBackup } from "../../../types";
import { Button } from "../../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog";

interface MountBackupsProps {
	mount: Mount | null;
	onOpenChange: (open: boolean) => void;
	onNotice: (message: string) => void;
}

const formatSize = (bytes: number | null) => {
	if (bytes === null || bytes === undefined) return "—";
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const formatDate = (iso: string) =>
	new Date(iso).toLocaleString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});

const statusClass = (status: string) =>
	status === "completed" ? "text-emerald-400" : status === "failed" ? "text-destructive" : "text-amber-400";

export function MountBackupsDialog({ mount, onOpenChange, onNotice }: MountBackupsProps) {
	const [backups, setBackups] = useState<MountBackup[]>([]);
	const [loading, setLoading] = useState(false);
	const [backingUp, setBackingUp] = useState(false);
	const [restoringId, setRestoringId] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);

	const load = async () => {
		if (!mount) return;
		setLoading(true);
		try {
			setBackups(await api.listMountBackups(mount.id));
			setLoaded(true);
		} catch (err) {
			onNotice(err instanceof Error ? err.message : "Failed to load backups");
		} finally {
			setLoading(false);
		}
	};

	const handleBackup = async () => {
		if (!mount) return;
		setBackingUp(true);
		try {
			const record = await api.backupMount(mount.id);
			setBackups((prev) => [record, ...prev.filter((entry) => entry.id !== record.id)]);
		} catch (err) {
			onNotice(err instanceof Error ? err.message : "Backup failed");
		} finally {
			setBackingUp(false);
		}
	};

	const handleRestore = async (backup: MountBackup) => {
		if (!mount) return;
		setRestoringId(backup.id);
		try {
			await api.restoreMountBackup(mount.id, backup.id);
			onNotice(`Restored backup from ${formatDate(backup.createdAt)} into "${mount.name}"`);
		} catch (err) {
			onNotice(err instanceof Error ? err.message : "Restore failed");
		} finally {
			setRestoringId(null);
		}
	};

	const open = mount !== null;

	useEffect(() => {
		if (!mount) return;
		setLoaded(false);
		void load();
	}, [mount?.id]);

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) {
					setLoaded(false);
					setBackups([]);
				}
				onOpenChange(next);
			}}
		>
			<DialogContent className="sm:max-w-[520px] bg-card border-border text-foreground rounded-2xl shadow-2xl max-h-[85vh] overflow-y-auto">
				<DialogHeader>
					<DialogTitle className="text-lg font-bold text-foreground">
						Backups{mount ? ` — ${mount.name}` : ""}
					</DialogTitle>
					<DialogDescription className="text-xs text-muted-foreground">
						Manual tar archives of the volume, encrypted at rest. Restore stops the running container, replaces the
						volume contents, and restarts it.
					</DialogDescription>
				</DialogHeader>

				<div className="flex items-center justify-between gap-3 pt-3">
					<Button variant="outline" size="sm" className="h-8 px-3 text-xs rounded-lg" onClick={load} disabled={loading}>
						{loading ? "Refreshing..." : "Refresh"}
					</Button>
					<Button
						size="sm"
						className="h-8 px-4 text-xs rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-semibold"
						onClick={handleBackup}
						disabled={backingUp}
					>
						{backingUp ? "Backing up..." : "Back Up Now"}
					</Button>
				</div>

				<div className="pt-3">
					{backups.length === 0 ? (
						<p className="text-sm text-muted-foreground text-center py-8 border border-dashed border-border rounded-xl">
							{loaded ? "No backups yet. Trigger one manually." : "Loading..."}
						</p>
					) : (
						<div className="grid gap-2">
							{backups.map((backup) => (
								<div
									key={backup.id}
									className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl border border-border bg-[#0d0d11]/60"
								>
									<div className="min-w-0">
										<p className={`text-xs font-semibold ${statusClass(backup.status)}`}>
											{backup.status}
											<span className="text-muted-foreground font-normal ml-2">
												{formatSize(backup.sizeBytes)}
												{backup.isEncrypted ? " · encrypted" : ""}
											</span>
										</p>
										<p className="text-[11px] text-muted-foreground font-mono mt-0.5 truncate max-w-full sm:max-w-[300px]">
											{backup.filename ?? backup.id}
										</p>
										<p className="text-[11px] text-muted-foreground mt-0.5">{formatDate(backup.createdAt)}</p>
									</div>
									<div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
										{backup.status === "completed" && (
											<a
												href={api.mountBackupDownloadUrl(mount?.id ?? "", backup.id)}
												className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border text-xs text-muted-foreground hover:text-foreground hover:border-primary/40 transition-all"
											>
												<Download className="h-3.5 w-3.5" />
												Download
											</a>
										)}
										<Button
											variant="ghost"
											size="sm"
											className="h-8 px-3 text-xs text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg"
											disabled={backup.status !== "completed" || restoringId !== null}
											onClick={() => handleRestore(backup)}
										>
											<RotateCcw className={`h-3.5 w-3.5 ${restoringId === backup.id ? "animate-spin" : ""}`} />
											{restoringId === backup.id ? "Restoring..." : "Restore"}
										</Button>
									</div>
								</div>
							))}
						</div>
					)}
				</div>

				<DialogFooter className="justify-start sm:justify-end border-t border-border/40 pt-3">
					<Button
						variant="ghost"
						size="sm"
						className="h-9 px-4 text-xs rounded-lg hover:bg-[#1a1a21]"
						onClick={() => onOpenChange(false)}
					>
						Close
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
