import { Badge } from "../ui/badge";
import { cn } from "../../lib/utils";
import type { TeamRole } from "../../types";

const ROLE_STYLES: Record<TeamRole, string> = {
	owner: "border-orange-500/30 bg-orange-500/10 text-orange-400",
	admin: "border-blue-500/30 bg-blue-500/10 text-blue-400",
	member: "border-zinc-600/40 bg-zinc-500/10 text-zinc-400",
};

export function TeamRoleBadge({ role, className }: { role: TeamRole; className?: string }) {
	return (
		<Badge variant="outline" className={cn(ROLE_STYLES[role], "text-[10px] uppercase tracking-wider", className)}>
			{role}
		</Badge>
	);
}
