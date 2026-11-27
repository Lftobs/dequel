import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Plus, Users, UsersRound } from "lucide-react";
import { useState } from "react";
import * as api from "../api/client";
import { TeamRoleBadge } from "../components/teams/RoleBadges";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";

export function Teams() {
	const navigate = useNavigate();
	const queryClient = useQueryClient();

	const { data: me } = useQuery({
		queryKey: ["auth", "me"],
		queryFn: () => api.getMe(),
		retry: false,
	});
	const isInstanceAdmin = me?.instanceRole === "owner" || me?.instanceRole === "admin";

	const { data: teams = [], isLoading } = useQuery({
		queryKey: ["teams"],
		queryFn: () => api.listTeams(),
		retry: false,
	});

	const [createOpen, setCreateOpen] = useState(false);
	const [name, setName] = useState("");
	const [slug, setSlug] = useState("");
	const [createError, setCreateError] = useState("");

	const createTeamMutation = useMutation({
		mutationFn: (data: { name: string; slug?: string }) => api.createTeam(data),
		onSuccess: async (team) => {
			setCreateOpen(false);
			setName("");
			setSlug("");
			setCreateError("");
			await queryClient.invalidateQueries({ queryKey: ["teams"] });
			navigate({ to: "/teams/$teamId", params: { teamId: team.id } });
		},
		onError: (err: Error) => setCreateError(err.message || "Failed to create team"),
	});

	const handleCreate = (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim()) return;
		setCreateError("");
		createTeamMutation.mutate({
			name: name.trim(),
			slug: slug.trim() || undefined,
		});
	};

	if (isLoading) {
		return (
			<div className="flex flex-col items-center justify-center py-32 space-y-4">
				<div className="w-10 h-10 border-2 border-amber-500 border-t-transparent rounded-full animate-spin" />
				<div className="text-zinc-500 text-xs tracking-wider uppercase">Loading Teams...</div>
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
							Team Access Control
						</Badge>
						<h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight text-foreground md:text-3xl">
							<UsersRound className="h-7 w-7 text-orange-500" />
							Teams
						</h1>
						<p className="max-w-2xl text-xs md:text-sm text-muted-foreground leading-relaxed">
							Organize members and their projects. Teams you own or administer grant full control over their projects.
						</p>
					</div>

					<div className="w-full grid grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap items-center sm:gap-3">
						<div className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card/60 px-4 py-3 shadow-inner">
							<div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500/10 text-orange-400 ring-1 ring-orange-500/20">
								<UsersRound className="h-4 w-4" />
							</div>
							<div>
								<div className="text-xs font-semibold text-foreground">{teams.length} Teams</div>
								<div className="text-[10px] text-muted-foreground">
									{isInstanceAdmin ? "All instances" : "Your membership"}
								</div>
							</div>
						</div>

						{isInstanceAdmin && (
							<Button
								onClick={() => {
									setCreateError("");
									setCreateOpen(true);
								}}
								className="bg-orange-500 hover:bg-orange-600 text-white font-semibold text-xs h-11 px-4 rounded-xl shadow-md transition-all gap-1.5"
							>
								<Plus className="h-4 w-4" />
								New Team
							</Button>
						)}
					</div>
				</div>
			</div>

			{teams.length === 0 ? (
				<div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 py-16 text-center px-4">
					<div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary/60 text-muted-foreground mb-3">
						<UsersRound className="h-6 w-6" />
					</div>
					<h3 className="text-sm font-semibold text-foreground">
						{isInstanceAdmin ? "No teams yet" : "You are not a member of any team yet"}
					</h3>
					<p className="text-xs text-muted-foreground max-w-sm mt-1">
						{isInstanceAdmin
							? "Create the first team to organize members and share projects with them."
							: "Ask an instance admin to send you an invitation to join a team."}
					</p>
					{isInstanceAdmin && (
						<Button
							size="sm"
							onClick={() => setCreateOpen(true)}
							variant="outline"
							className="text-xs border-orange-500/40 text-orange-400 hover:bg-orange-500/10 mt-4"
						>
							Create First Team
						</Button>
					)}
				</div>
			) : (
				<Card className="border-border/60 bg-card/60 backdrop-blur-sm shadow-xl overflow-hidden">
					<CardContent className="p-0">
						<div className="divide-y divide-border/40">
							{teams.map((team) => (
								<Link
									key={team.id}
									to="/teams/$teamId"
									params={{ teamId: team.id }}
									className="flex items-center gap-3 sm:gap-4 px-4 sm:px-6 py-4 hover:bg-muted/20 transition-colors group"
								>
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
											{team.memberCount} member{team.memberCount === 1 ? "" : "s"}
										</div>
									</div>
									<div className="shrink-0 flex items-center gap-2">
										{team.callerRole ? (
											<TeamRoleBadge role={team.callerRole} />
										) : (
											<span className="hidden sm:inline text-[10px] text-muted-foreground/70 uppercase tracking-wider">
												Not a member
											</span>
										)}
										<ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-orange-400 transition-colors" />
									</div>
								</Link>
							))}
						</div>
					</CardContent>
				</Card>
			)}

			<Dialog open={createOpen} onOpenChange={(open) => !open && setCreateOpen(false)}>
				<DialogContent className="sm:max-w-[420px] bg-[#0c0c10] border-border text-foreground rounded-2xl shadow-2xl p-5">
					<DialogHeader className="space-y-1.5">
						<DialogTitle className="text-lg font-bold text-foreground">Create Team</DialogTitle>
						<DialogDescription className="text-xs text-muted-foreground leading-relaxed">
							Teams group members and the projects they share. Invite teammates after creation to hand them access.
						</DialogDescription>
					</DialogHeader>

					<form onSubmit={handleCreate} className="space-y-3.5 py-1">
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground">Team Name</label>
							<Input
								placeholder="e.g. Platform Engineering"
								value={name}
								onChange={(e) => setName(e.target.value)}
								className="h-9 text-xs bg-background/60 border-border font-medium"
								required
							/>
						</div>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground">
								Slug <span className="text-muted-foreground font-normal">(optional)</span>
							</label>
							<Input
								placeholder="auto-generated from name"
								value={slug}
								onChange={(e) => setSlug(e.target.value)}
								className="h-9 text-xs bg-background/60 border-border font-mono"
							/>
						</div>

						{createError && (
							<p className="text-xs text-red-400 bg-red-500/10 p-2.5 rounded-lg border border-red-500/20">
								{createError}
							</p>
						)}

						<DialogFooter className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t border-border/40">
							<Button
								type="button"
								variant="ghost"
								onClick={() => setCreateOpen(false)}
								disabled={createTeamMutation.isPending}
								className="h-9 text-xs px-4 rounded-xl hover:bg-muted"
							>
								Cancel
							</Button>
							<Button
								type="submit"
								disabled={createTeamMutation.isPending || !name.trim()}
								className="bg-orange-500 hover:bg-orange-600 text-white font-semibold h-9 text-xs px-5 rounded-xl shadow-lg transition-all"
							>
								{createTeamMutation.isPending ? "Creating..." : "Create Team"}
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
		</div>
	);
}
