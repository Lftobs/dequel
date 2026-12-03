import { Plus, Trash2 } from "lucide-react";
import { Button } from "../../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../ui/card";
import { Input } from "../../ui/input";

export interface ComposeEnvPair {
	id: string;
	key: string;
	value: string;
}

export interface ComposeServiceRow {
	id: string;
	serviceName: string;
	port: string;
	subdomain: string;
	env: ComposeEnvPair[];
}

interface ComposeServiceRoutingProps {
	servicesList: ComposeServiceRow[];
	onAddRow: () => void;
	onRemoveRow: (id: string) => void;
	onUpdateRow: (id: string, field: keyof Omit<ComposeServiceRow, "env">, val: string) => void;
	onAddEnv: (rowId: string) => void;
	onRemoveEnv: (rowId: string, pairId: string) => void;
	onUpdateEnv: (rowId: string, pairId: string, field: keyof Omit<ComposeEnvPair, "id">, val: string) => void;
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export const emptyEnvPair = (): ComposeEnvPair => ({ id: newId(), key: "", value: "" });

export const envPairsToRecord = (pairs: ComposeEnvPair[]): Record<string, string> => {
	const record: Record<string, string> = {};
	for (const pair of pairs) {
		if (pair.key.trim()) record[pair.key.trim()] = pair.value;
	}
	return record;
};

export const recordToEnvPairs = (env: unknown): ComposeEnvPair[] => {
	if (!env || typeof env !== "object" || Array.isArray(env)) return [];
	return Object.entries(env as Record<string, unknown>)
		.map(([key, value]) => ({ id: newId(), key, value: typeof value === "string" ? value : String(value ?? "") }))
		.filter((pair) => pair.key);
};

export function ComposeServiceRouting({
	servicesList,
	onAddRow,
	onRemoveRow,
	onUpdateRow,
	onAddEnv,
	onRemoveEnv,
	onUpdateEnv,
}: ComposeServiceRoutingProps) {
	return (
		<Card className="bg-[#0c0c0e]/60 border-[#222227] rounded-xl overflow-hidden">
			<CardHeader className="p-6 pb-4 border-b border-[#222227]">
				<CardTitle className="text-base text-zinc-200">Ingress &amp; Service Routing</CardTitle>
				<CardDescription className="text-xs text-zinc-400">
					Map exposed services to public URLs. Entry service receives primary domain traffic; additional services
					receive subdomain routes. Each service can also carry its own environment variables; a service value wins over
					a project-wide one on collision.
				</CardDescription>
			</CardHeader>
			<CardContent className="p-6 space-y-4">
				<div className="space-y-3">
					{servicesList.map((item, index) => (
						<div key={item.id} className="p-3.5 rounded-xl bg-[#141418] border border-[#222227] space-y-3">
							<div className="flex items-center justify-between">
								<div className="flex items-center gap-2">
									<span className="text-[11px] font-bold text-orange-500 uppercase tracking-wider">
										Service #{index + 1}
									</span>
									{index === 0 && (
										<span className="px-2 py-0.5 rounded text-[10px] font-bold bg-orange-500/20 text-orange-400 border border-orange-500/40 uppercase tracking-wider">
											ENTRY
										</span>
									)}
								</div>
								{servicesList.length > 1 && index > 0 && (
									<Button
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => onRemoveRow(item.id)}
										className="h-7 text-xs text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 px-2 rounded-lg"
									>
										<Trash2 className="h-3.5 w-3.5 mr-1" /> Remove
									</Button>
								)}
							</div>

							<div className="grid grid-cols-1 md:grid-cols-3 gap-3">
								<div>
									<label
										htmlFor={`compose-service-${item.id}`}
										className="block text-[11px] font-semibold text-zinc-400 mb-1"
									>
										Service Name
									</label>
									<Input
										id={`compose-service-${item.id}`}
										placeholder="e.g. web or app"
										value={item.serviceName}
										onChange={(e) => onUpdateRow(item.id, "serviceName", e.target.value)}
										className="bg-[#0c0c0e] border-[#222227] text-zinc-200 text-xs h-9 font-mono focus:border-orange-500"
									/>
								</div>
								<div>
									<label
										htmlFor={`compose-port-${item.id}`}
										className="block text-[11px] font-semibold text-zinc-400 mb-1"
									>
										Internal Port
									</label>
									<Input
										id={`compose-port-${item.id}`}
										placeholder="e.g. 80 or 3000"
										type="number"
										value={item.port}
										onChange={(e) => onUpdateRow(item.id, "port", e.target.value)}
										className="bg-[#0c0c0e] border-[#222227] text-zinc-200 text-xs h-9 font-mono focus:border-orange-500"
									/>
								</div>
								<div>
									<label
										htmlFor={`compose-subdomain-${item.id}`}
										className="block text-[11px] font-semibold text-zinc-400 mb-1"
									>
										Routing Target
									</label>
									{index === 0 ? (
										<div className="flex items-center gap-1.5 h-9 px-3 bg-[#0c0c0e] border border-[#222227] rounded-lg text-xs text-zinc-400 font-mono">
											<span className="px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-400 border border-orange-500/30 text-[10px] font-bold">
												ROOT
											</span>
											<span className="text-zinc-500 text-[11px]">Primary Domain Ingress</span>
										</div>
									) : (
										<Input
											id={`compose-subdomain-${item.id}`}
											placeholder="e.g. api (subdomain)"
											value={item.subdomain}
											onChange={(e) => onUpdateRow(item.id, "subdomain", e.target.value)}
											className="bg-[#0c0c0e] border-[#222227] text-zinc-200 text-xs h-9 font-mono focus:border-orange-500"
										/>
									)}
								</div>
							</div>

							<div className="pt-1 space-y-2">
								<div className="flex items-center justify-between">
									<label htmlFor={`compose-env-${item.id}`} className="text-[11px] font-semibold text-zinc-400">
										Service Environment
									</label>
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => onAddEnv(item.id)}
										className="h-7 px-2 text-[11px] border-[#222227] bg-[#0c0c0e] hover:bg-[#1a1a20] text-zinc-400 hover:text-zinc-200 rounded-lg"
									>
										<Plus className="h-3 w-3 mr-1 text-orange-500" /> Add Variable
									</Button>
								</div>
								{item.env.length === 0 ? (
									<p id={`compose-env-${item.id}`} className="text-[11px] text-zinc-600">
										No service-specific variables. Project-wide env vars still apply to every service.
									</p>
								) : (
									<div className="space-y-2">
										{item.env.map((pair) => (
											<div key={pair.id} className="flex items-center gap-2">
												<Input
													aria-label={`Environment variable name for service ${item.serviceName || index + 1}`}
													placeholder="KEY"
													value={pair.key}
													onChange={(e) => onUpdateEnv(item.id, pair.id, "key", e.target.value)}
													className="bg-[#0c0c0e] border-[#222227] text-zinc-200 text-xs h-8 font-mono focus:border-orange-500"
												/>
												<Input
													aria-label={`Environment variable value for ${pair.key || "unnamed variable"}`}
													placeholder="value"
													value={pair.value}
													onChange={(e) => onUpdateEnv(item.id, pair.id, "value", e.target.value)}
													className="bg-[#0c0c0e] border-[#222227] text-zinc-200 text-xs h-8 font-mono focus:border-orange-500"
												/>
												<Button
													type="button"
													variant="ghost"
													size="sm"
													aria-label={`Remove variable ${pair.key || "row"}`}
													onClick={() => onRemoveEnv(item.id, pair.id)}
													className="h-8 w-8 p-0 text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
												>
													<Trash2 className="h-3.5 w-3.5" />
												</Button>
											</div>
										))}
									</div>
								)}
							</div>
						</div>
					))}

					<Button
						type="button"
						onClick={onAddRow}
						variant="outline"
						className="w-full bg-[#141418] border-dashed border-[#222227] hover:border-orange-500/50 text-xs text-zinc-400 hover:text-zinc-200 font-semibold flex items-center justify-center gap-1.5 h-9 rounded-xl transition-all"
					>
						<Plus className="h-3.5 w-3.5 text-orange-500" /> Add Another Service Route
					</Button>
				</div>
			</CardContent>
		</Card>
	);
}
