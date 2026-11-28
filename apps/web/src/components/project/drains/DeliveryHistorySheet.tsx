import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import * as api from "../../../api/client";
import type { LogDrain, LogDrainDelivery } from "../../../types/log-drains";
import { Badge } from "../../ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../../ui/sheet";

interface DeliveryHistorySheetProps {
	drain: LogDrain | null;
	onOpenChange: (open: boolean) => void;
}

const formatTimestamp = (iso: string): string =>
	new Date(iso).toLocaleString([], {
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});

const STATUS_STYLES: Record<string, string> = {
	delivered: "border-emerald-500/30 text-emerald-400 bg-emerald-500/10",
	failed: "border-red-500/30 text-red-400 bg-red-500/10",
};

export function DeliveryHistorySheet({ drain, onOpenChange }: DeliveryHistorySheetProps) {
	const open = drain !== null;
	const { data: deliveries = [], isLoading } = useQuery({
		queryKey: ["drain-deliveries", drain?.id],
		queryFn: () => api.listLogDrainDeliveries(drain!.id),
		enabled: Boolean(drain),
		refetchInterval: 10_000,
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
					<SheetTitle className="text-lg font-bold text-foreground truncate pr-8">{drain?.name ?? ""}</SheetTitle>
					<SheetDescription className="text-xs text-muted-foreground">
						Delivery history with response statuses and failure reasons. Newest first, capped at 100.
					</SheetDescription>
				</SheetHeader>
				<div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-3">
					{isLoading && (
						<div className="flex items-center justify-center py-12">
							<Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
						</div>
					)}
					{!isLoading && deliveries.length === 0 && (
						<div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
							No batches delivered yet. The drainer only ships new output while a deployment is running.
						</div>
					)}
					{deliveries.map((delivery: LogDrainDelivery) => (
						<div key={delivery.id} className="rounded-xl border border-border bg-[#0d0d11]/60 p-3.5 space-y-2">
							<div className="flex items-center justify-between gap-3 flex-wrap">
								<div className="flex items-center gap-2">
									<Badge
										variant="outline"
										className={`text-[10px] uppercase px-2 py-0.5 ${STATUS_STYLES[delivery.status] ?? ""}`}
									>
										{delivery.status}
									</Badge>
									<span className="text-xs text-muted-foreground">{delivery.lines} lines</span>
									{delivery.attempts > 1 && (
										<span className="text-[11px] text-muted-foreground">{delivery.attempts} attempts</span>
									)}
								</div>
								<span className="text-[11px] text-muted-foreground font-mono">
									{formatTimestamp(delivery.createdAt)}
								</span>
							</div>
							{delivery.responseStatus !== null && (
								<p className="text-xs text-muted-foreground">
									Response <span className="font-mono text-foreground/80">{delivery.responseStatus}</span>
								</p>
							)}
							{delivery.lastError && (
								<p className="text-xs text-destructive/90 font-mono break-words leading-relaxed">
									{delivery.lastError}
								</p>
							)}
						</div>
					))}
				</div>
			</SheetContent>
		</Sheet>
	);
}
