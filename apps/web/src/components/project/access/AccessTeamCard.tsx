import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Users } from "lucide-react";
import { useState } from "react";
import * as api from "../../../api/client";
import type { TeamSummary } from "../../../types";
import { Card, CardContent, CardHeader, CardTitle } from "../../ui/card";

interface TeamCardProps {
	projectId: string;
	team: TeamSummary | null;
}

export function AccessTeamCard({ projectId, team }: TeamCardProps) {
	const queryClient = useQueryClient();
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);

	const { data: teams = [] } = useQuery({
		queryKey: ["teams"],
		queryFn: () => api.listTeams(),
		retry: false,
	});

	const teamOptions = team
		? teams.some((option) => option.id === team.id)
			? teams
			: [{ id: team.id, name: team.name, slug: team.slug }, ...teams]
		: teams;

	const assignMutation = useMutation({
		mutationFn: (teamId: string | null) => api.updateProject(projectId, { teamId }),
		onSuccess: async () => {
			setError("");
			await queryClient.invalidateQueries({ queryKey: ["project", projectId] });
			await queryClient.invalidateQueries({ queryKey: ["projects"] });
			await queryClient.invalidateQueries({ queryKey: ["project-access", projectId] });
		},
		onError: (err: Error) => setError(err.message || "Failed to update team assignment"),
	});

	const handleAssign = async (teamId: string) => {
		setSaving(true);
		try {
			await assignMutation.mutateAsync(teamId || null);
		} finally {
			setSaving(false);
		}
	};

	return (
		<Card className="border-border/60 bg-card/60 backdrop-blur-sm shadow-xl overflow-hidden">
			<CardHeader className="border-b border-border/40 pb-5">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
					<div className="flex items-center gap-3">
						<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/10 text-orange-500 ring-1 ring-orange-500/20">
							<Users className="h-5 w-5" />
						</div>
						<div>
							<CardTitle className="text-lg font-semibold text-foreground">Owning Team</CardTitle>
							<p className="text-xs text-muted-foreground mt-0.5">
								Team members inherit access to this project through their team role.
							</p>
						</div>
					</div>

					<div className="w-full sm:w-56 shrink-0">
						<label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1">
							Assigned Team
						</label>
						<select
							value={team?.id ?? ""}
							disabled={saving || assignMutation.isPending}
							onChange={(e) => handleAssign(e.target.value)}
							className="h-9 w-full rounded-md border border-border/80 bg-card px-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-orange-500/50"
							aria-label="Assigned team"
						>
							<option value="">No team</option>
							{teamOptions.map((option) => (
								<option key={option.id} value={option.id}>
									{option.name}
								</option>
							))}
						</select>
					</div>
				</div>
			</CardHeader>

			<CardContent className="pt-6 space-y-3">
				{team ? (
					<div className="flex items-center gap-3 rounded-xl border border-border/60 bg-background/30 p-4">
						<div className="w-10 h-10 rounded-xl bg-orange-500/10 text-orange-400 ring-1 ring-orange-500/20 flex items-center justify-center font-bold text-sm shrink-0">
							{team.name.charAt(0).toUpperCase()}
						</div>
						<div className="min-w-0 flex-1">
							<div className="flex flex-wrap items-center gap-2">
								<p className="font-semibold text-sm text-foreground truncate">{team.name}</p>
								<span className="font-mono text-[10px] text-muted-foreground bg-black/30 border border-border/50 rounded px-1.5 py-0.5">
									{team.slug}
								</span>
							</div>
							<div className="flex items-center gap-1.5 mt-1 text-[11px] text-muted-foreground">
								<Users className="h-3 w-3" />
								{team.memberCount} member{team.memberCount === 1 ? "" : "s"} inherit access
							</div>
						</div>
						<Link
							to="/teams/$teamId"
							params={{ teamId: team.id }}
							className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-400 hover:text-orange-300 transition-colors shrink-0"
						>
							View team
							<ArrowUpRight className="h-3 w-3" />
						</Link>
					</div>
				) : (
					<div className="rounded-xl border border-dashed border-border/80 p-4 text-xs text-muted-foreground">
						No team owns this project. Assign one above so its members can access it without individual grants.
					</div>
				)}

				{error && (
					<p className="text-xs text-red-400 bg-red-500/10 p-2.5 rounded-lg border border-red-500/20">{error}</p>
				)}
			</CardContent>
		</Card>
	);
}
