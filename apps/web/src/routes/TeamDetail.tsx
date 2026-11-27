import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Users } from "lucide-react";
import * as api from "../api/client";
import { TeamInvitationsCard } from "../components/teams/TeamInvitationsCard";
import { TeamMembersCard } from "../components/teams/TeamMembersCard";
import { TeamRoleBadge } from "../components/teams/RoleBadges";
import { TeamSettingsCard } from "../components/teams/TeamSettingsCard";
import { Button } from "../components/ui/button";

export function TeamDetail({ teamId }: { teamId: string }) {
	const { data: me } = useQuery({
		queryKey: ["auth", "me"],
		queryFn: () => api.getMe(),
		retry: false,
	});
	const isInstanceAdmin = me?.instanceRole === "owner" || me?.instanceRole === "admin";

	const {
		data: team,
		isLoading,
		isError,
	} = useQuery({
		queryKey: ["team", teamId],
		queryFn: () => api.getTeam(teamId),
		retry: false,
	});

	if (isLoading) {
		return (
			<div className="flex flex-col items-center justify-center py-32 space-y-4">
				<div className="w-10 h-10 border-2 border-amber-500 border-t-transparent rounded-full animate-spin" />
				<div className="text-zinc-500 text-xs tracking-wider uppercase">Loading Team...</div>
			</div>
		);
	}

	if (!team || isError) {
		return (
			<div className="min-h-[60vh] flex flex-col items-center justify-center text-center p-6 select-none">
				<div className="w-16 h-16 rounded-2xl bg-gradient-to-b from-[#1a1a1f] to-[#121215] border border-[#222227] flex items-center justify-center mb-6 shadow-xl">
					<Users className="h-7 w-7 text-amber-500" />
				</div>
				<h2 className="text-2xl font-bold text-zinc-100 tracking-tight mb-2">Team Not Found</h2>
				<p className="text-zinc-500 text-xs max-w-sm leading-normal mb-8">
					This team does not exist or you do not have access to it.
				</p>
				<Button
					onClick={() => window.history.back()}
					className="bg-[#141418] border border-[#222227] hover:bg-[#1a1a21] hover:border-[#33333b] text-zinc-350 hover:text-white text-xs h-9 px-5 rounded-lg flex items-center gap-2 transition-all shadow-md"
				>
					<ArrowLeft className="h-3.5 w-3.5" /> Back
				</Button>
			</div>
		);
	}

	const canManage = isInstanceAdmin || team.callerRole === "owner";

	return (
		<div className="mx-auto max-w-6xl space-y-6 pb-12">
			<div className="flex flex-col sm:flex-row sm:items-center gap-4">
				<div className="flex items-start sm:items-center gap-3 min-w-0">
					<Button variant="ghost" size="icon" asChild className="h-8 w-8 text-muted-foreground shrink-0">
						<Link to="/teams" aria-label="Back to teams">
							<ArrowLeft className="h-4 w-4" />
						</Link>
					</Button>
					<div className="w-11 h-11 rounded-xl bg-orange-500/10 text-orange-400 ring-1 ring-orange-500/20 flex items-center justify-center font-bold text-base shrink-0">
						{team.name.charAt(0).toUpperCase()}
					</div>
					<div className="min-w-0">
						<div className="flex flex-wrap items-center gap-2">
							<h1 className="text-xl font-bold text-foreground truncate">{team.name}</h1>
							<span className="font-mono text-[10px] text-muted-foreground bg-black/30 border border-border/50 rounded px-1.5 py-0.5">
								{team.slug}
							</span>
							{team.callerRole ? (
								<TeamRoleBadge role={team.callerRole} />
							) : (
								<span className="text-[10px] text-muted-foreground/70 uppercase tracking-wider">
									Instance admin view
								</span>
							)}
						</div>
						<div className="flex items-center gap-1.5 mt-1 text-xs text-muted-foreground">
							<Users className="h-3.5 w-3.5" />
							{team.memberCount} member{team.memberCount === 1 ? "" : "s"}
						</div>
					</div>
				</div>
			</div>

			{canManage && <TeamSettingsCard team={team} />}

			<div className="space-y-6">
				<TeamMembersCard teamId={team.id} canManage={canManage} />
				<TeamInvitationsCard teamId={team.id} canManage={canManage} />
			</div>
		</div>
	);
}
