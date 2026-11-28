import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ListTodo, Plus } from "lucide-react";
import { useState } from "react";
import * as api from "../../../api/client";
import type { Environment } from "../../../types";
import type { ScheduledTask, TaskRunOutcome } from "../../../types/tasks";
import { Button } from "../../ui/button";
import { CreateTaskDialog } from "./CreateTaskDialog";
import { RunHistoryDrawer } from "./RunHistoryDrawer";
import { TaskList } from "./TaskList";

interface TasksTabProps {
	projectId: string;
	environments: Environment[];
	defaultEnvironmentId: string | null;
}

export function TasksTab({ projectId, environments, defaultEnvironmentId }: TasksTabProps) {
	const queryClient = useQueryClient();
	const { data: tasks = [], refetch } = useQuery({
		queryKey: ["tasks", projectId],
		queryFn: () => api.listTasks(projectId),
	});
	const [createOpen, setCreateOpen] = useState(false);
	const [historyTask, setHistoryTask] = useState<ScheduledTask | null>(null);

	const invalidate = async () => {
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: ["tasks", projectId] }),
			historyTask ? queryClient.invalidateQueries({ queryKey: ["task-runs", historyTask.id] }) : Promise.resolve(),
		]);
	};

	const handleToggle = async (task: ScheduledTask, enabled: boolean) => {
		await api.updateTask(task.id, { enabled });
		await invalidate();
	};

	const handleRunNow = async (task: ScheduledTask): Promise<TaskRunOutcome | null> => {
		const outcome = await api.triggerTaskRun(task.id);
		setHistoryTask(task);
		await invalidate();
		return outcome;
	};

	const handleDelete = async (task: ScheduledTask) => {
		await api.deleteTask(task.id);
		if (historyTask?.id === task.id) setHistoryTask(null);
		await invalidate();
	};

	return (
		<div className="space-y-6">
			{tasks.length === 0 ? (
				<div className="flex flex-col items-center justify-center border border-dashed border-border rounded-2xl p-6 sm:p-12 text-center bg-card/20 backdrop-blur-sm relative overflow-hidden group min-h-[350px]">
					<div className="absolute inset-0 bg-gradient-to-br from-primary/5 via-transparent to-transparent opacity-50 pointer-events-none" />
					<div className="relative w-16 h-16 rounded-2xl bg-gradient-to-b from-[#1a1a1f] to-[#121215] border border-border flex items-center justify-center mb-6 shadow-xl group-hover:border-primary/30 transition-colors duration-300">
						<div className="absolute inset-0 bg-primary/10 rounded-2xl blur-lg opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
						<ListTodo className="h-6 w-6 text-muted-foreground group-hover:text-primary transition-colors" />
					</div>
					<h3 className="text-lg font-semibold text-foreground mb-2">No Scheduled Tasks</h3>
					<p className="text-sm text-muted-foreground max-w-sm mb-6 leading-relaxed">
						Run commands inside your live container on a cron schedule — cleanups, migrations, report generation — with
						full run history.
					</p>
					<Button
						onClick={() => setCreateOpen(true)}
						className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold flex items-center gap-2 px-5 py-2 rounded-xl transition-all shadow-lg hover:shadow-primary/20"
					>
						<Plus className="h-4 w-4" /> Create Task
					</Button>
				</div>
			) : (
				<div className="space-y-4">
					<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
						<div>
							<h2 className="text-lg font-semibold text-foreground">Scheduled Tasks</h2>
							<p className="text-sm text-muted-foreground">
								Commands that run inside the live container on a cron schedule.
							</p>
						</div>
						<Button
							onClick={() => setCreateOpen(true)}
							className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold flex items-center justify-center gap-1.5 px-4 h-9 rounded-xl transition-all shadow-md w-full sm:w-auto"
						>
							<Plus className="h-4.5 w-4.5" /> Add Task
						</Button>
					</div>
					<TaskList
						tasks={tasks}
						onToggle={handleToggle}
						onRunNow={handleRunNow}
						onHistory={setHistoryTask}
						onDelete={handleDelete}
					/>
				</div>
			)}

			<CreateTaskDialog
				projectId={projectId}
				environments={environments}
				defaultEnvironmentId={defaultEnvironmentId}
				open={createOpen}
				onOpenChange={setCreateOpen}
				onCreated={refetch}
			/>

			<RunHistoryDrawer task={historyTask} onOpenChange={(open) => !open && setHistoryTask(null)} />
		</div>
	);
}
