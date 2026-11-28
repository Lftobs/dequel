import { Archive, FileText, FolderTree, HardDrive, Package, Trash2 } from "lucide-react";
import { useState } from "react";
import * as api from "../../../api/client";
import type { Mount, MountType } from "../../../types";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog";
import { Input } from "../../ui/input";

interface MountsListProps {
	mounts: Mount[];
	onChanged: () => void;
	onBackups: (mount: Mount) => void;
}

const TYPE_META: Record<MountType, { label: string; icon: typeof HardDrive; className: string }> = {
	volume: {
		label: "Volume",
		icon: Package,
		className: "border-primary/20 text-primary bg-primary/5",
	},
	bind: {
		label: "Bind",
		icon: FolderTree,
		className: "border-emerald-500/20 text-emerald-400 bg-emerald-500/5",
	},
	file: {
		label: "File",
		icon: FileText,
		className: "border-sky-500/20 text-sky-400 bg-sky-500/5",
	},
};

const MountTypeBadge = ({ type }: { type: MountType }) => {
	const meta = TYPE_META[type];
	const Icon = meta.icon;
	return (
		<Badge variant="outline" className={`text-[10px] uppercase px-2 py-0.5 gap-1 ${meta.className}`}>
			<Icon className="h-3 w-3" />
			{meta.label}
		</Badge>
	);
};

const sourceLabel = (mount: Mount) => {
	if (mount.type === "bind") return mount.hostPath ?? "—";
	if (mount.type === "volume") return mount.volumeName ?? "—";
	return "read-only content";
};

export function MountsList({ mounts, onChanged, onBackups }: MountsListProps) {
	const [deletingMount, setDeletingMount] = useState<Mount | null>(null);
	const [pruningMount, setPruningMount] = useState<Mount | null>(null);
	const [pruneConfirmText, setPruneConfirmText] = useState("");
	const [notice, setNotice] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const handleDelete = async () => {
		if (!deletingMount) return;
		setBusy(true);
		try {
			await api.deleteMount(deletingMount.id);
			setDeletingMount(null);
			onChanged();
		} catch (err) {
			setNotice(err instanceof Error ? err.message : "Failed to delete mount");
			setDeletingMount(null);
		} finally {
			setBusy(false);
		}
	};

	const handlePrune = async () => {
		if (!pruningMount) return;
		setBusy(true);
		try {
			await api.pruneMount(pruningMount.id);
			setNotice(`Volume for "${pruningMount.name}" removed on the node`);
			setPruningMount(null);
			setPruneConfirmText("");
		} catch (err) {
			setNotice(err instanceof Error ? err.message : "Failed to prune volume");
			setPruningMount(null);
			setPruneConfirmText("");
		} finally {
			setBusy(false);
		}
	};

	if (mounts.length === 0) {
		return (
			<div className="flex flex-col items-center justify-center border border-dashed border-border rounded-2xl p-8 text-center bg-card/20 min-h-[220px]">
				<div className="w-14 h-14 rounded-2xl bg-gradient-to-b from-[#1a1a1f] to-[#121215] border border-border flex items-center justify-center mb-4 shadow-xl">
					<Archive className="h-5 w-5 text-muted-foreground" />
				</div>
				<h3 className="text-base font-semibold text-foreground mb-1">No Mounts</h3>
				<p className="text-sm text-muted-foreground max-w-sm leading-relaxed">
					Add volume, bind, or file mounts to attach persistent storage and configuration to your deployments.
				</p>
			</div>
		);
	}

	return (
		<div className="space-y-3">
			{notice && (
				<div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border bg-card/40">
					<p className="text-xs text-muted-foreground break-all">{notice}</p>
					<Button variant="ghost" size="sm" className="h-7 px-2 text-xs shrink-0" onClick={() => setNotice(null)}>
						Dismiss
					</Button>
				</div>
			)}
			<div className="grid gap-3">
				{mounts.map((mount) => (
					<div
						key={mount.id}
						className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 sm:p-4 rounded-xl border border-border bg-card/40 hover:bg-card/80 transition-all gap-3 sm:gap-4 group"
					>
						<div className="flex items-start sm:items-center gap-3 min-w-0">
							<div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0 border border-primary/15 mt-0.5 sm:mt-0">
								<HardDrive className="h-5 w-5" />
							</div>
							<div className="min-w-0">
								<div className="flex items-center gap-2 flex-wrap">
									<span className="font-semibold text-sm text-foreground truncate">{mount.name}</span>
									<MountTypeBadge type={mount.type} />
									{mount.environmentName && (
										<Badge
											variant="outline"
											className="text-[10px] uppercase border-border text-muted-foreground px-2 py-0.5"
										>
											{mount.environmentName}
										</Badge>
									)}
								</div>
								<code className="block text-xs text-muted-foreground font-mono mt-1 truncate max-w-full sm:max-w-[420px]">
									{mount.targetPath}
									{mount.type !== "file" && (
										<span className="text-muted-foreground/60">
											{" <- "}
											{sourceLabel(mount)}
										</span>
									)}
								</code>
							</div>
						</div>
						<div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
							{mount.type === "volume" && (
								<Button
									variant="ghost"
									size="sm"
									className="h-8 px-3 text-xs text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg"
									onClick={() => onBackups(mount)}
								>
									Backups
								</Button>
							)}
							{mount.type === "volume" && (
								<Button
									variant="ghost"
									size="sm"
									className="h-8 px-3 text-xs text-muted-foreground hover:text-foreground hover:bg-secondary/40 rounded-lg"
									onClick={() => {
										setPruneConfirmText("");
										setPruningMount(mount);
									}}
								>
									Prune
								</Button>
							)}
							<Button
								variant="ghost"
								size="icon"
								className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg opacity-100 sm:opacity-80 sm:group-hover:opacity-100 transition-all"
								onClick={() => setDeletingMount(mount)}
								aria-label={`Delete ${mount.name}`}
							>
								<Trash2 className="h-4 w-4" />
							</Button>
						</div>
					</div>
				))}
			</div>

			<Dialog open={deletingMount !== null} onOpenChange={(open) => !open && setDeletingMount(null)}>
				<DialogContent className="sm:max-w-[400px] bg-card border-border text-foreground rounded-2xl shadow-2xl">
					<DialogHeader>
						<DialogTitle className="text-lg font-bold text-foreground">Delete Mount</DialogTitle>
						<DialogDescription className="text-xs text-muted-foreground mt-2">
							Removes the <span className="font-semibold text-foreground">{deletingMount?.name}</span> mount definition
							from the project. The underlying volume stays on the node until pruned. Redeploy to unmount it from the
							container.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter className="flex justify-end gap-2 pt-4 border-t border-border/40">
						<Button
							variant="ghost"
							onClick={() => setDeletingMount(null)}
							className="h-9 text-xs px-4 rounded-lg hover:bg-[#1a1a21]"
						>
							Cancel
						</Button>
						<Button
							onClick={handleDelete}
							disabled={busy}
							className="bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold text-xs h-9 px-4 rounded-lg transition-all"
						>
							Delete Mount
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			<Dialog open={pruningMount !== null} onOpenChange={(open) => !open && setPruningMount(null)}>
				<DialogContent className="sm:max-w-[420px] bg-card border-border text-foreground rounded-2xl shadow-2xl">
					<DialogHeader>
						<DialogTitle className="text-lg font-bold text-foreground">Prune Volume</DialogTitle>
						<DialogDescription className="text-xs text-muted-foreground mt-2">
							This removes the named volume{" "}
							<span className="font-mono font-semibold text-foreground break-all">{pruningMount?.volumeName}</span> from
							the node, deleting its data permanently. The mount definition stays; the volume is recreated empty on the
							next deploy.
						</DialogDescription>
					</DialogHeader>
					<div className="grid gap-2 pt-3">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
							Type <span className="font-mono text-foreground">{pruningMount?.name}</span> to confirm
						</label>
						<Input
							value={pruneConfirmText}
							onChange={(e) => setPruneConfirmText(e.target.value)}
							placeholder={pruningMount?.name}
							className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm rounded-lg"
						/>
					</div>
					<DialogFooter className="flex justify-end gap-2 pt-4 border-t border-border/40">
						<Button
							variant="ghost"
							onClick={() => {
								setPruningMount(null);
								setPruneConfirmText("");
							}}
							className="h-9 text-xs px-4 rounded-lg hover:bg-[#1a1a21]"
						>
							Cancel
						</Button>
						<Button
							onClick={handlePrune}
							disabled={busy || pruneConfirmText !== pruningMount?.name}
							className="bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold text-xs h-9 px-4 rounded-lg transition-all"
						>
							Prune Volume
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
