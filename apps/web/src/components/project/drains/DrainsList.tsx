import { History, Radio, Trash2 } from "lucide-react";
import { useState } from "react";
import type { LogDrain, LogDrainTestResult } from "../../../types/log-drains";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog";

interface DrainsListProps {
	drains: LogDrain[];
	onToggle: (drain: LogDrain, enabled: boolean) => Promise<void>;
	onTest: (drain: LogDrain) => Promise<LogDrainTestResult | null>;
	onHistory: (drain: LogDrain) => void;
	onDelete: (drain: LogDrain) => Promise<void>;
}

export function DrainsList({ drains, onToggle, onTest, onHistory, onDelete }: DrainsListProps) {
	const [notices, setNotices] = useState<Record<string, string>>({});
	const [noticeTone, setNoticeTone] = useState<Record<string, "ok" | "bad">>({});
	const [testingIds, setTestingIds] = useState<Set<string>>(new Set());
	const [deletingId, setDeletingId] = useState<string | null>(null);

	const setNotice = (id: string, message: string, tone: "ok" | "bad") => {
		setNotices((prev) => ({ ...prev, [id]: message }));
		setNoticeTone((prev) => ({ ...prev, [id]: tone }));
		setTimeout(() => {
			setNotices((prev) => {
				const next = { ...prev };
				delete next[id];
				return next;
			});
		}, 6000);
	};

	const handleTest = async (drain: LogDrain) => {
		setTestingIds((prev) => new Set(prev).add(drain.id));
		try {
			const outcome = await onTest(drain);
			if (!outcome) return;
			if (outcome.status === "delivered") {
				setNotice(drain.id, `Endpoint answered ${outcome.responseStatus ?? "ok"}`, "ok");
			} else {
				setNotice(
					drain.id,
					`Failed${outcome.responseStatus ? ` with ${outcome.responseStatus}` : ""}${outcome.error ? ` — ${outcome.error}` : ""}`,
					"bad",
				);
			}
		} finally {
			setTestingIds((prev) => {
				const next = new Set(prev);
				next.delete(drain.id);
				return next;
			});
		}
	};

	const handleDelete = async () => {
		if (!deletingId) return;
		const drain = drains.find((d) => d.id === deletingId);
		setDeletingId(null);
		if (drain) await onDelete(drain);
	};

	return (
		<div className="space-y-6">
			<div className="grid gap-3">
				{drains.map((drain) => (
					<div
						key={drain.id}
						className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 sm:p-4 rounded-xl border border-border bg-card/40 hover:bg-card/80 transition-all gap-3 sm:gap-4 group"
					>
						<div className="flex items-start sm:items-center gap-3 sm:gap-4 min-w-0">
							<div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0 border border-primary/15">
								<Radio className="h-5 w-5" />
							</div>
							<div className="min-w-0">
								<div className="flex items-center gap-2 flex-wrap">
									<span className="font-semibold text-sm text-foreground truncate">{drain.name}</span>
									{drain.environmentName ? (
										<Badge
											variant="outline"
											className="text-[10px] uppercase border-primary/20 text-primary bg-primary/5 px-2 py-0.5"
										>
											{drain.environmentName}
										</Badge>
									) : (
										<Badge variant="outline" className="text-[10px] uppercase px-2 py-0.5">
											all environments
										</Badge>
									)}
									{drain.hasSecret && (
										<Badge variant="outline" className="text-[10px] uppercase px-2 py-0.5">
											signed
										</Badge>
									)}
									{!drain.enabled && (
										<Badge variant="outline" className="text-[10px] uppercase px-2 py-0.5 text-muted-foreground">
											paused
										</Badge>
									)}
								</div>
								<a
									href={drain.url}
									target="_blank"
									rel="noreferrer"
									className="block text-xs text-muted-foreground font-mono mt-1 truncate max-w-full sm:max-w-[380px] hover:text-primary transition-colors"
								>
									{drain.url}
								</a>
								<p className="text-xs text-muted-foreground mt-1">
									Batches every {drain.batchSeconds}s
									{Object.keys(drain.extraHeaders ?? {}).length > 0 && (
										<span className="mx-1.5" aria-hidden>
											·
										</span>
									)}
									{Object.keys(drain.extraHeaders ?? {}).length > 0 &&
										`${Object.keys(drain.extraHeaders).length} custom header(s)`}
								</p>
								{notices[drain.id] && (
									<p
										className={`text-[11px] mt-1 font-medium ${
											noticeTone[drain.id] === "ok" ? "text-emerald-400" : "text-destructive"
										}`}
									>
										{notices[drain.id]}
									</p>
								)}
							</div>
						</div>
						<div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
							<Button
								variant="ghost"
								size="icon"
								className="h-8 w-8 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg"
								disabled={testingIds.has(drain.id)}
								onClick={() => handleTest(drain)}
								aria-label={`Test ${drain.name}`}
							>
								<span
									className={`text-[10px] font-bold uppercase tracking-wider ${
										testingIds.has(drain.id) ? "animate-pulse" : ""
									}`}
								>
									Test
								</span>
							</Button>
							<Button
								variant="ghost"
								size="icon"
								className="h-8 w-8 text-muted-foreground hover:text-foreground hover:bg-secondary/40 rounded-lg"
								onClick={() => onHistory(drain)}
								aria-label={`Delivery history for ${drain.name}`}
							>
								<History className="h-4 w-4" />
							</Button>
							<button
								type="button"
								onClick={() => onToggle(drain, !drain.enabled).then(() => undefined)}
								className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 focus:ring-offset-background ${
									drain.enabled ? "bg-primary" : "bg-muted"
								}`}
								aria-label="Toggle Drain"
							>
								<span
									className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-background shadow-md ring-0 transition duration-200 ease-in-out ${
										drain.enabled ? "translate-x-4" : "translate-x-0"
									}`}
								/>
							</button>
							<Button
								variant="ghost"
								size="icon"
								className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg opacity-100 sm:opacity-80 sm:group-hover:opacity-100 transition-all"
								onClick={() => setDeletingId(drain.id)}
								aria-label={`Delete ${drain.name}`}
							>
								<Trash2 className="h-4 w-4" />
							</Button>
						</div>
					</div>
				))}
			</div>

			<Dialog
				open={deletingId !== null}
				onOpenChange={(open) => {
					if (!open) setDeletingId(null);
				}}
			>
				<DialogContent className="sm:max-w-[400px] bg-card border-border text-foreground rounded-2xl shadow-2xl">
					<DialogHeader>
						<DialogTitle className="text-lg font-bold text-foreground">Delete Log Drain</DialogTitle>
						<DialogDescription className="text-xs text-muted-foreground mt-2">
							Are you sure you want to delete this drain? Its delivery history will be removed as well.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter className="flex justify-end gap-2 pt-4 border-t border-border/40">
						<Button
							variant="ghost"
							onClick={() => setDeletingId(null)}
							className="h-10 text-xs px-4 rounded-xl hover:bg-[#1a1a21]"
						>
							Cancel
						</Button>
						<Button
							onClick={handleDelete}
							className="bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold h-10 text-xs px-5 rounded-xl shadow-lg transition-all"
						>
							Delete Drain
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
