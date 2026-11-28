import { History, ListTodo, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ScheduledTask, TaskRunOutcome } from "../../../types/tasks";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog";
import { describeCron } from "./cron-preview";

interface TaskListProps {
	tasks: ScheduledTask[];
	onToggle: (task: ScheduledTask, enabled: boolean) => Promise<void>;
	onRunNow: (task: ScheduledTask) => Promise<TaskRunOutcome | null>;
	onHistory: (task: ScheduledTask) => void;
	onDelete: (task: ScheduledTask) => Promise<void>;
}

const timeAgo = (iso: string | null | undefined): string => {
	if (!iso) return "";
	const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
	if (minutes <= 0) return "soon";
	if (minutes < 60) return `in ${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `in ${hours}h`;
	return `in ${Math.floor(hours / 24)}d`;
};

export function TaskList({ tasks, onToggle, onRunNow, onHistory, onDelete }: TaskListProps) {
	const [notices, setNotices] = useState<Record<string, string>>({});
	const [runningTaskIds, setRunningTaskIds] = useState<Set<string>>(new Set());
	const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null);

	const handleRunNow = async (task: ScheduledTask) => {
		setRunningTaskIds((prev) => new Set(prev).add(task.id));
		try {
			const outcome = await onRunNow(task);
			if (outcome?.skipped) {
				setNotices((prev) => ({ ...prev, [task.id]: `Skipped — ${outcome.reason ?? "a run is already in progress"}` }));
			} else if (outcome) {
				setNotices((prev) => ({ ...prev, [task.id]: "Run started" }));
			}
			setTimeout(() => {
				setNotices((prev) => {
					const next = { ...prev };
					delete next[task.id];
					return next;
				});
			}, 5000);
		} finally {
			setRunningTaskIds((prev) => {
				const next = new Set(prev);
				next.delete(task.id);
				return next;
			});
		}
	};

	const handleDelete = async () => {
		if (!deletingTaskId) return;
		const task = tasks.find((t) => t.id === deletingTaskId);
		setDeletingTaskId(null);
		if (task) await onDelete(task);
	};

	return (
		<div className="space-y-6">
			<div className="grid gap-3">
				{tasks.map((task) => (
					<div
						key={task.id}
						className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 sm:p-4 rounded-xl border border-border bg-card/40 hover:bg-card/80 transition-all gap-3 sm:gap-4 group"
					>
						<div className="flex items-start sm:items-center gap-3 sm:gap-4 min-w-0">
							<div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0 border border-primary/15 mt-0.5 sm:mt-0">
								<ListTodo className="h-5 w-5" />
							</div>
							<div className="min-w-0">
								<div className="flex items-center gap-2 flex-wrap">
									<span className="font-semibold text-sm text-foreground truncate">{task.name}</span>
									{task.environmentName && (
										<Badge
											variant="outline"
											className="text-[10px] uppercase border-primary/20 text-primary bg-primary/5 px-2 py-0.5"
										>
											{task.environmentName}
										</Badge>
									)}
									{task.overlap === "allow" && (
										<Badge variant="outline" className="text-[10px] uppercase px-2 py-0.5">
											parallel
										</Badge>
									)}
									{!task.enabled && (
										<Badge variant="outline" className="text-[10px] uppercase px-2 py-0.5 text-muted-foreground">
											paused
										</Badge>
									)}
								</div>
								<code className="block text-xs text-muted-foreground font-mono mt-1 truncate max-w-full sm:max-w-[420px]">
									{task.command}
								</code>
								<p className="text-xs text-muted-foreground mt-1 leading-relaxed">
									<span className="font-mono text-[11px] text-foreground/70">{task.cron}</span>
									<span className="mx-1.5">·</span>
									{describeCron(task.cron)}
									{task.enabled && task.nextRunAt && (
										<span className="ml-1.5 text-primary/80 font-medium">{timeAgo(task.nextRunAt)}</span>
									)}
								</p>
								{notices[task.id] && <p className="text-[11px] mt-1 text-amber-400 font-medium">{notices[task.id]}</p>}
							</div>
						</div>
						<div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
							<Button
								variant="ghost"
								size="icon"
								className="h-8 w-8 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg"
								disabled={runningTaskIds.has(task.id)}
								onClick={() => handleRunNow(task)}
								aria-label={`Run ${task.name} now`}
							>
								<Play className={`h-4 w-4 ${runningTaskIds.has(task.id) ? "animate-pulse" : ""}`} />
							</Button>
							<Button
								variant="ghost"
								size="icon"
								className="h-8 w-8 text-muted-foreground hover:text-foreground hover:bg-secondary/40 rounded-lg"
								onClick={() => onHistory(task)}
								aria-label={`Run history for ${task.name}`}
							>
								<History className="h-4 w-4" />
							</Button>
							<button
								type="button"
								onClick={() => onToggle(task, !task.enabled).then(() => undefined)}
								className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 focus:ring-offset-background ${
									task.enabled ? "bg-primary" : "bg-muted"
								}`}
								aria-label="Toggle Task"
							>
								<span
									className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-background shadow-md ring-0 transition duration-200 ease-in-out ${
										task.enabled ? "translate-x-4" : "translate-x-0"
									}`}
								/>
							</button>
							<Button
								variant="ghost"
								size="icon"
								className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg opacity-100 sm:opacity-80 sm:group-hover:opacity-100 transition-all"
								onClick={() => setDeletingTaskId(task.id)}
								aria-label={`Delete ${task.name}`}
							>
								<Trash2 className="h-4 w-4" />
							</Button>
						</div>
					</div>
				))}
			</div>

			<Dialog
				open={deletingTaskId !== null}
				onOpenChange={(open) => {
					if (!open) setDeletingTaskId(null);
				}}
			>
				<DialogContent className="sm:max-w-[400px] bg-card border-border text-foreground rounded-2xl shadow-2xl">
					<DialogHeader>
						<DialogTitle className="text-lg font-bold text-foreground">Delete Task</DialogTitle>
						<DialogDescription className="text-xs text-muted-foreground mt-2">
							Are you sure you want to delete this task? Its run history will be removed as well.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter className="flex justify-end gap-2 pt-4 border-t border-border/40">
						<Button
							variant="ghost"
							onClick={() => setDeletingTaskId(null)}
							className="h-10 text-xs px-4 rounded-xl hover:bg-[#1a1a21]"
						>
							Cancel
						</Button>
						<Button
							onClick={handleDelete}
							className="bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold h-10 text-xs px-5 rounded-xl shadow-lg transition-all"
						>
							Delete Task
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
