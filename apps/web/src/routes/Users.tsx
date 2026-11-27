import { useQuery } from "@tanstack/react-query";
import { ShieldAlert, UserCog } from "lucide-react";
import * as api from "../api/client";
import { UsersTable } from "../components/users/UsersTable";
import { Badge } from "../components/ui/badge";

export function Users() {
	const { data: me, isLoading } = useQuery({
		queryKey: ["auth", "me"],
		queryFn: () => api.getMe(),
		retry: false,
	});

	const isAdmin = me?.instanceRole === "owner" || me?.instanceRole === "admin";

	if (isLoading) {
		return (
			<div className="flex flex-col items-center justify-center py-32 space-y-4">
				<div className="w-10 h-10 border-2 border-amber-500 border-t-transparent rounded-full animate-spin" />
				<div className="text-zinc-500 text-xs tracking-wider uppercase">Loading Users...</div>
			</div>
		);
	}

	if (!me?.authenticated || !isAdmin) {
		return (
			<div className="min-h-[60vh] flex flex-col items-center justify-center text-center p-6 select-none">
				<div className="w-16 h-16 rounded-2xl bg-gradient-to-b from-[#1a1a1f] to-[#121215] border border-[#222227] flex items-center justify-center mb-6 shadow-xl">
					<ShieldAlert className="h-7 w-7 text-amber-500" />
				</div>
				<h2 className="text-2xl font-bold text-zinc-100 tracking-tight mb-2">Instance Admins Only</h2>
				<p className="text-zinc-500 text-xs max-w-sm leading-normal">
					User management is restricted to instance owners and admins.
				</p>
			</div>
		);
	}

	return (
		<div className="mx-auto max-w-6xl space-y-8 pb-12">
			<div className="relative overflow-hidden rounded-3xl border border-border/60 bg-gradient-to-br from-card/80 via-card/40 to-background p-6 md:p-8 backdrop-blur-md shadow-2xl">
				<div className="absolute -right-20 -top-20 h-64 w-64 rounded-full bg-orange-500/10 blur-3xl pointer-events-none" />
				<div className="relative z-10 flex flex-col justify-between gap-6 md:flex-row md:items-center">
					<div className="space-y-2">
						<Badge
							variant="outline"
							className="border-orange-500/30 bg-orange-500/10 text-orange-400 text-[10px] font-mono uppercase tracking-widest px-2.5 py-0.5"
						>
							Identity Administration
						</Badge>
						<h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight text-foreground md:text-3xl">
							<UserCog className="h-7 w-7 text-orange-500" />
							Users
						</h1>
						<p className="max-w-2xl text-xs md:text-sm text-muted-foreground leading-relaxed">
							Promote or demote instance roles, disable accounts, and audit how every user authenticates.
						</p>
					</div>
				</div>
			</div>

			<UsersTable currentUserId={me.userId} />
		</div>
	);
}
