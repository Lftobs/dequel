import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Radio } from "lucide-react";
import { useState } from "react";
import * as api from "../../../api/client";
import type { Environment } from "../../../types";
import type { LogDrain, LogDrainTestResult } from "../../../types/log-drains";
import { Button } from "../../ui/button";
import { CreateDrainDialog } from "./CreateDrainDialog";
import { DeliveryHistorySheet } from "./DeliveryHistorySheet";
import { DrainsList } from "./DrainsList";

interface DrainsSectionProps {
	projectId: string;
	environments: Environment[];
	defaultEnvironmentId: string | null;
}

export function DrainsSection({ projectId, environments, defaultEnvironmentId }: DrainsSectionProps) {
	const queryClient = useQueryClient();
	const { data: drains = [], refetch } = useQuery({
		queryKey: ["log-drains", projectId],
		queryFn: () => api.listLogDrains(projectId),
	});
	const [createOpen, setCreateOpen] = useState(false);
	const [historyDrain, setHistoryDrain] = useState<LogDrain | null>(null);

	const invalidate = async () => {
		await queryClient.invalidateQueries({ queryKey: ["log-drains", projectId] });
		if (historyDrain) await queryClient.invalidateQueries({ queryKey: ["drain-deliveries", historyDrain.id] });
	};

	const handleToggle = async (drain: LogDrain, enabled: boolean) => {
		await api.updateLogDrain(drain.id, { enabled });
		await invalidate();
	};

	const handleTest = async (drain: LogDrain): Promise<LogDrainTestResult | null> => {
		try {
			const outcome = await api.testLogDrain(drain.id);
			await invalidate();
			return outcome;
		} catch (err) {
			return {
				status: "failed",
				responseStatus: null,
				error: err instanceof Error ? err.message : "Test request failed",
				attempts: 0,
				deliveryId: "",
			};
		}
	};

	const handleDelete = async (drain: LogDrain) => {
		await api.deleteLogDrain(drain.id);
		if (historyDrain?.id === drain.id) setHistoryDrain(null);
		await invalidate();
	};

	return (
		<div className="space-y-4 pt-2">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
				<div className="min-w-0">
					<h2 className="text-lg font-semibold text-foreground">Log Drains</h2>
					<p className="text-sm text-muted-foreground">
						Forward the running deployment's container logs to your own platform in signed batches.
					</p>
				</div>
				<Button
					onClick={() => setCreateOpen(true)}
					className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold flex items-center justify-center gap-1.5 px-4 h-9 rounded-xl transition-all shadow-md w-full sm:w-auto"
				>
					<Plus className="h-4 w-4" /> Add Drain
				</Button>
			</div>

			{drains.length === 0 ? (
				<div className="flex flex-col items-center justify-center border border-dashed border-border rounded-2xl p-6 sm:p-10 text-center bg-card/20 backdrop-blur-sm min-h-[200px]">
					<div className="w-14 h-14 rounded-2xl bg-gradient-to-b from-[#1a1a1f] to-[#121215] border border-border flex items-center justify-center mb-4 shadow-xl">
						<Radio className="h-5 w-5 text-muted-foreground" />
					</div>
					<h3 className="text-base font-semibold text-foreground mb-1">No Log Drains</h3>
					<p className="text-sm text-muted-foreground max-w-sm leading-relaxed mb-4">
						Send this project's runtime logs to Axiom, New Relic, CloudWatch, or any https collector.
					</p>
					<Button
						onClick={() => setCreateOpen(true)}
						variant="outline"
						className="h-9 px-4 rounded-xl text-xs border-border hover:border-primary/40 bg-transparent"
					>
						<Plus className="h-3.5 w-3.5" /> Add Drain
					</Button>
				</div>
			) : (
				<DrainsList
					drains={drains}
					onToggle={handleToggle}
					onTest={handleTest}
					onHistory={setHistoryDrain}
					onDelete={handleDelete}
				/>
			)}

			<CreateDrainDialog
				projectId={projectId}
				environments={environments}
				defaultEnvironmentId={defaultEnvironmentId}
				open={createOpen}
				onOpenChange={setCreateOpen}
				onCreated={refetch}
			/>

			<DeliveryHistorySheet drain={historyDrain} onOpenChange={(open) => !open && setHistoryDrain(null)} />
		</div>
	);
}
