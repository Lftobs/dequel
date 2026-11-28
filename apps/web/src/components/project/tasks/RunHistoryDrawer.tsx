import { useQuery } from "@tanstack/react-query";
import { Loader2, Terminal } from "lucide-react";
import * as api from "../../../api/client";
import type { ScheduledTask, TaskRun } from "../../../types/tasks";
import { Badge } from "../../ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../../ui/sheet";

interface RunHistoryDrawerProps {
	task: ScheduledTask | null;
	onOpenChange: (open: boolean) => void;
}

const STATUS_STYLES: Record<string, string> = {
	running: "border-sky-500/30 text-sky-400 bg-sky-500/10",
	succeeded: "border-emerald-500/30 text-emerald-400 bg-emerald-500/10",
	failed: "border-red-500/30 text-red-400 bg-red-500/10",
	skipped: "border-amber-500/30 text-amber-400 bg-amber-500/10",
};

const formatTimestamp = (iso: string | null): string => {
	if (!iso) return "";
	const date = new Date(iso);
	return date.toLocaleString([], {
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});
};

export function RunHistoryDrawer({ task, onOpenChange }: RunHistoryDrawerProps) {
	const open = task !== null;
	const { data: runs = [], isLoading } = useQuery({
		queryKey: ["task-runs", task?.id],
		queryFn: () => api.listTaskRuns(task!.id),
		enabled: Boolean(task),
		refetchInterval: (query) =>
			(query.state.data ?? []).some((run: TaskRun) => run.status === "running") ? 3000 : false,
	});

	return (
		<Sheet
			open={open}
			onOpenChange={(next) => {
				if (!next) onOpenChange(false);
			}}
		>
			<SheetContent className="sm:max-w-[520px] max-w-full bg-card border-l border-border p-0">
				<SheetHeader className="px-6 pt-6 pb-4 border-b border-border/40">
					<SheetTitle className="text-lg font-bold text-foreground truncate pr-8">{task?.name ?? ""}</SheetTitle>
					<SheetDescription className="text-xs text-muted-foreground">
						Run history with captured output and exit codes. Newer runs first.
					</SheetDescription>
				</SheetHeader>
				<div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-3">
					{isLoading && (
						<div className="flex items-center justify-center py-12">
							<Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
						</div>
					)}
					{!isLoading && runs.length === 0 && (
						<div className="flex flex-col items-center justify-center py-12 text-center">
							<div className="w-12 h-12 rounded-xl bg-[#121215] border border-border flex items-center justify-center mb-3">
								<Terminal className="h-5 w-5 text-muted-foreground" />
							</div>
							<p className="text-sm text-muted-foreground">No runs recorded yet.</p>
						</div>
					)}
					{runs.map((run) => (
						<div key={run.id} className="rounded-xl border border-border bg-[#0d0d11] p-3.5 space-y-2.5">
							<div className="flex items-center justify-between gap-2 flex-wrap">
								<div className="flex items-center gap-2 flex-wrap">
									<Badge
										variant="outline"
										className={`text-[10px] uppercase px-2 py-0.5 ${STATUS_STYLES[run.status] ?? ""}`}
									>
										{run.status}
									</Badge>
									<Badge variant="outline" className="text-[10px] uppercase px-2 py-0.5 text-muted-foreground">
										{run.trigger}
									</Badge>
									{run.exitCode !== null && (
										<span
											className={`text-[11px] font-mono font-semibold ${run.exitCode === 0 ? "text-emerald-400" : "text-red-400"}`}
										>
											exit {run.exitCode}
										</span>
									)}
								</div>
								<span className="text-[10px] text-muted-foreground font-mono">{formatTimestamp(run.startedAt)}</span>
							</div>
							{run.containerName && (
								<p className="text-[10px] text-muted-foreground font-mono truncate">{run.containerName}</p>
							)}
							<pre className="text-[11px] leading-relaxed font-mono text-foreground/80 whitespace-pre-wrap break-words max-h-56 overflow-y-auto rounded-lg bg-black/40 border border-border/40 p-2.5">
								{run.output ?? "(no output)"}
							</pre>
						</div>
					))}
				</div>
			</SheetContent>
		</Sheet>
	);
}
