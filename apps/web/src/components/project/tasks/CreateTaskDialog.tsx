import type React from "react";
import { useMemo, useState } from "react";
import * as api from "../../../api/client";
import type { Environment } from "../../../types";
import type { TaskOverlap } from "../../../types/tasks";
import { Button } from "../../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../ui/dialog";
import { Input } from "../../ui/input";
import { describeCron, isValidCronExpression } from "./cron-preview";

interface CreateTaskDialogProps {
	projectId: string;
	environments: Environment[];
	defaultEnvironmentId: string | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onCreated: () => void;
}

const CRON_PRESETS = ["* * * * *", "*/5 * * * *", "0 * * * *", "0 3 * * *", "30 4 * * 0"];

export function CreateTaskDialog({
	projectId,
	environments,
	defaultEnvironmentId,
	open,
	onOpenChange,
	onCreated,
}: CreateTaskDialogProps) {
	const [name, setName] = useState("");
	const [command, setCommand] = useState("");
	const [cron, setCron] = useState("0 3 * * *");
	const [environmentId, setEnvironmentId] = useState<string>(defaultEnvironmentId ?? "");
	const [overlap, setOverlap] = useState<TaskOverlap>("skip");
	const [retention, setRetention] = useState("50");
	const [error, setError] = useState<string | null>(null);
	const [submitting, setSubmitting] = useState(false);

	const preview = useMemo(() => describeCron(cron), [cron]);

	const reset = () => {
		setName("");
		setCommand("");
		setCron("0 3 * * *");
		setEnvironmentId(defaultEnvironmentId ?? "");
		setOverlap("skip");
		setRetention("50");
		setError(null);
	};

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim() || !command.trim()) return;
		setSubmitting(true);
		setError(null);
		try {
			await api.createTask(projectId, {
				name: name.trim(),
				command: command.trim(),
				cron: cron.trim(),
				environmentId: environmentId || null,
				overlap,
				retentionRuns: Number(retention) || 50,
			});
			reset();
			onOpenChange(false);
			onCreated();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to create task");
		} finally {
			setSubmitting(false);
		}
	};

	const inputClass =
		"flex h-10 w-full rounded-lg border border-input bg-[#0d0d11] px-3 py-2 text-sm shadow-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent";

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) reset();
				onOpenChange(next);
			}}
		>
			<DialogContent className="sm:max-w-[480px] bg-card border-border text-foreground rounded-2xl shadow-2xl max-h-[90vh] overflow-y-auto">
				<DialogHeader>
					<DialogTitle className="text-lg font-bold text-foreground">Create Scheduled Task</DialogTitle>
					<DialogDescription className="text-xs text-muted-foreground">
						Run a command inside the project's live container on a cron schedule.
					</DialogDescription>
				</DialogHeader>
				<form onSubmit={submit} className="space-y-4 pt-2">
					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Name</label>
						<Input
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder="Nightly database cleanup"
							required
							className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm rounded-lg"
						/>
					</div>

					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Command</label>
						<Input
							value={command}
							onChange={(e) => setCommand(e.target.value)}
							placeholder="php artisan migrate --force"
							required
							className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm font-mono rounded-lg"
						/>
						<p className="text-[11px] text-muted-foreground leading-relaxed">
							Executed as <code className="font-mono">sh -lc</code> inside the running deployment container.
						</p>
					</div>

					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
							Schedule (cron)
						</label>
						<Input
							value={cron}
							onChange={(e) => setCron(e.target.value)}
							placeholder="*/5 * * * *"
							required
							className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm font-mono rounded-lg"
						/>
						<div className="flex flex-wrap gap-1.5">
							{CRON_PRESETS.map((preset) => (
								<button
									key={preset}
									type="button"
									onClick={() => setCron(preset)}
									className="text-[10px] font-mono px-2 py-1 rounded-md border border-border bg-[#0d0d11] text-muted-foreground hover:text-foreground hover:border-primary/40 transition-all"
								>
									{preset}
								</button>
							))}
						</div>
						<p
							className={`text-[11px] leading-relaxed ${isValidCronExpression(cron) ? "text-primary/90" : "text-destructive"}`}
						>
							{preview}
						</p>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
						<div className="grid gap-2">
							<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
								Environment
							</label>
							<select value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)} className={inputClass}>
								<option value="">All environments (latest running)</option>
								{environments.map((env) => (
									<option key={env.id} value={env.id}>
										{env.name}
									</option>
								))}
							</select>
						</div>
						<div className="grid gap-2">
							<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Overlap</label>
							<select
								value={overlap}
								onChange={(e) => setOverlap(e.target.value as TaskOverlap)}
								className={inputClass}
							>
								<option value="skip">Skip if a run is active</option>
								<option value="allow">Allow parallel runs</option>
							</select>
						</div>
					</div>

					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
							Run history retention
						</label>
						<Input
							type="number"
							min={1}
							value={retention}
							onChange={(e) => setRetention(e.target.value)}
							className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm rounded-lg"
						/>
						<p className="text-[11px] text-muted-foreground leading-relaxed">
							Finished runs beyond this count are pruned after each completion.
						</p>
					</div>

					{error && <p className="text-xs text-destructive font-medium">{error}</p>}

					<div className="flex justify-end gap-2 pt-2">
						<Button
							type="button"
							variant="ghost"
							onClick={() => {
								reset();
								onOpenChange(false);
							}}
							className="h-10 text-xs px-4 rounded-xl hover:bg-[#1a1a21]"
						>
							Cancel
						</Button>
						<Button
							type="submit"
							disabled={submitting}
							className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold h-10 text-xs px-5 rounded-xl shadow-lg hover:shadow-primary/20 transition-all"
						>
							Create Task
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
