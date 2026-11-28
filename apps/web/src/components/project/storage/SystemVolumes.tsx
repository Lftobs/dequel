import { HardDrive } from "lucide-react";
import type { Volume } from "../../../types";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../ui/table";

interface SystemVolumesProps {
	volumes: Volume[];
}

const formatDate = (iso: string) =>
	new Date(iso).toLocaleDateString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
	});

export function SystemVolumes({ volumes }: SystemVolumesProps) {
	return (
		<div className="rounded-xl border border-border bg-card/35 backdrop-blur-sm overflow-hidden">
			<div className="px-4 py-3 border-b border-border bg-[#0b0b0f]/50 flex items-center gap-2">
				<HardDrive className="h-4 w-4 text-primary" />
				<h3 className="text-sm font-semibold text-foreground">System Data Volumes</h3>
				<span className="text-[11px] text-muted-foreground hidden sm:inline">
					Created automatically by the deploy pipeline
				</span>
			</div>
			{volumes.length === 0 ? (
				<p className="px-4 py-6 text-sm text-muted-foreground text-center">
					No system volumes yet. They appear after the first deployment.
				</p>
			) : (
				<>
					<div className="md:hidden divide-y divide-border">
						{volumes.map((volume) => (
							<div key={volume.id} className="p-3.5 space-y-1.5">
								<div className="flex items-center gap-2">
									<span className="font-mono text-sm font-semibold text-foreground break-all">{volume.mountPath}</span>
									{volume.managed && (
										<span className="inline-flex shrink-0 items-center rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
											Compose
										</span>
									)}
								</div>
								<div className="flex items-center justify-between text-xs text-muted-foreground font-mono">
									<span className="truncate">{volume.dockerVolumeName ?? "—"}</span>
									<span>{formatDate(volume.createdAt)}</span>
								</div>
							</div>
						))}
					</div>
					<div className="hidden md:block overflow-x-auto">
						<Table>
							<TableHeader className="bg-[#0b0b0f]/30">
								<TableRow className="border-border hover:bg-transparent">
									<TableHead className="text-xs font-semibold py-3">Mount Path</TableHead>
									<TableHead className="text-xs font-semibold py-3">Docker Volume</TableHead>
									<TableHead className="text-xs font-semibold py-3">Created</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{volumes.map((volume) => (
									<TableRow key={volume.id} className="border-border">
										<TableCell className="font-mono text-sm py-3 font-semibold text-foreground">
											<span className="flex items-center gap-2">
												{volume.mountPath}
												{volume.managed && (
													<span className="inline-flex shrink-0 items-center rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
														Compose
													</span>
												)}
											</span>
										</TableCell>
										<TableCell className="font-mono text-xs py-3 text-muted-foreground/75">
											{volume.dockerVolumeName ?? "—"}
										</TableCell>
										<TableCell className="text-xs py-3 text-muted-foreground">{formatDate(volume.createdAt)}</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</div>
				</>
			)}
		</div>
	);
}
