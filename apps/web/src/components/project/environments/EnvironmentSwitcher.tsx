import { GitBranch, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { cn } from "../../../lib/utils";
import type { Environment } from "../../../types";
import { Button } from "../../ui/button";
import { CreateEnvironmentDialog } from "./CreateEnvironmentDialog";
import { DeleteEnvironmentDialog } from "./DeleteEnvironmentDialog";

interface EnvironmentSwitcherProps {
	projectId: string;
	environments: Environment[];
	selected: Environment | null;
	onSelect: (slug: string) => void;
}

export function EnvironmentSwitcher({ projectId, environments, selected, onSelect }: EnvironmentSwitcherProps) {
	const [createOpen, setCreateOpen] = useState(false);
	const [deleteOpen, setDeleteOpen] = useState(false);
	const canDelete = selected !== null && selected.slug !== "production";

	return (
		<div className="flex items-center gap-3 min-w-0">
			<div className="hidden sm:block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground shrink-0 select-none">
				Environment
			</div>
			<div className="flex items-center gap-2 min-w-0 flex-1">
				<div className="flex items-center gap-1 rounded-full border border-border/60 bg-black/60 p-1 backdrop-blur-xl shadow-2xl shadow-black/40 max-w-full overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden touch-pan-x">
					{environments.map((env) => {
						const active = selected?.id === env.id;
						return (
							<button
								key={env.id}
								type="button"
								onClick={() => onSelect(env.slug)}
								title={env.branch ? `${env.name} (branch: ${env.branch})` : env.name}
								className={cn(
									"inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[11px] font-semibold transition-all duration-200 shrink-0 border",
									active
										? "bg-amber-500/15 text-amber-300 border-amber-500/30"
										: "text-muted-foreground hover:text-foreground hover:bg-white/5 border-transparent",
								)}
							>
								{env.name}
								{env.branch && <GitBranch className="h-3 w-3 opacity-70" />}
							</button>
						);
					})}
					<button
						type="button"
						onClick={() => setCreateOpen(true)}
						title="New environment"
						className="inline-flex items-center justify-center whitespace-nowrap rounded-full px-2.5 py-1.5 text-muted-foreground hover:text-foreground hover:bg-white/5 border border-transparent shrink-0 transition-all duration-200"
					>
						<Plus className="h-3.5 w-3.5" />
					</button>
				</div>
				{canDelete && (
					<Button
						variant="ghost"
						size="icon"
						onClick={() => setDeleteOpen(true)}
						className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 shrink-0"
						title={`Delete ${selected?.name} environment`}
					>
						<Trash2 className="h-3.5 w-3.5" />
					</Button>
				)}
			</div>

			<CreateEnvironmentDialog
				open={createOpen}
				onOpenChange={setCreateOpen}
				projectId={projectId}
				onCreated={onSelect}
			/>
			<DeleteEnvironmentDialog
				open={deleteOpen}
				onOpenChange={setDeleteOpen}
				projectId={projectId}
				environment={canDelete ? selected : null}
				onDeleted={() => onSelect("production")}
			/>
		</div>
	);
}
