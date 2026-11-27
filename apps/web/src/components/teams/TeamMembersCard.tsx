import { useQuery } from "@tanstack/react-query";
import { Trash2, UserMinus, Users } from "lucide-react";
import { useState } from "react";
import * as api from "../../api/client";
import { formatDateTime } from "../../lib/utils";
import type { TeamMember, TeamRole } from "../../types";
import { TeamRoleBadge } from "./RoleBadges";
import { Button } from "../ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";

interface TeamMembersCardProps {
	teamId: string;
	canManage: boolean;
}

export function TeamMembersCard({ teamId, canManage }: TeamMembersCardProps) {
	const { data: members = [], refetch } = useQuery({
		queryKey: ["team-members", teamId],
		queryFn: () => api.listTeamMembers(teamId),
		retry: false,
	});

	const [actionError, setActionError] = useState("");
	const [busyUserId, setBusyUserId] = useState<string | null>(null);
	const [removingMember, setRemovingMember] = useState<TeamMember | null>(null);
	const [removeError, setRemoveError] = useState("");

	const handleRoleChange = async (userId: string, role: TeamRole) => {
		setActionError("");
		setBusyUserId(userId);
		try {
			await api.updateTeamMemberRole(teamId, userId, role);
			await refetch();
		} catch (err: any) {
			setActionError(err.message || "Failed to update role");
		} finally {
			setBusyUserId(null);
		}
	};

	const handleRemove = async () => {
		if (!removingMember) return;
		setRemoveError("");
		try {
			await api.removeTeamMember(teamId, removingMember.userId);
			setRemovingMember(null);
			await refetch();
		} catch (err: any) {
			setRemoveError(err.message || "Failed to remove member");
		}
	};

	const roleSelectClass =
		"h-8 w-full sm:w-28 rounded-md border border-border/80 bg-card px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-orange-500/50 disabled:opacity-50";

	const renderRoleControl = (member: TeamMember) => {
		if (!canManage) return <TeamRoleBadge role={member.role} />;
		return (
			<select
				value={member.role}
				disabled={busyUserId === member.userId}
				onChange={(e) => handleRoleChange(member.userId, e.target.value as TeamRole)}
				className={roleSelectClass}
				aria-label={`Role for ${member.username}`}
			>
				<option value="owner">owner</option>
				<option value="admin">admin</option>
				<option value="member">member</option>
			</select>
		);
	};

	const renderRemoveButton = (member: TeamMember) => {
		if (!canManage) return null;
		return (
			<Button
				variant="ghost"
				size="icon"
				title={`Remove ${member.username}`}
				className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg shrink-0"
				onClick={() => {
					setRemoveError("");
					setRemovingMember(member);
				}}
			>
				<UserMinus className="h-4 w-4" />
			</Button>
		);
	};

	return (
		<Card className="border-border/60 bg-card/60 backdrop-blur-sm shadow-xl overflow-hidden">
			<CardHeader className="border-b border-border/40 pb-5">
				<div className="flex items-center gap-3">
					<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/10 text-orange-500 ring-1 ring-orange-500/20">
						<Users className="h-5 w-5" />
					</div>
					<div>
						<CardTitle className="text-lg font-semibold text-foreground">Members</CardTitle>
						<p className="text-xs text-muted-foreground mt-0.5">
							{canManage
								? "Adjust roles or remove teammates. Team admins manage projects; owners manage the team."
								: "Everyone with access to this team and their role."}
						</p>
					</div>
				</div>
			</CardHeader>

			<CardContent className="pt-6 space-y-4">
				{actionError && (
					<p className="text-xs text-red-400 bg-red-500/10 p-2.5 rounded-lg border border-red-500/20">{actionError}</p>
				)}

				{members.length === 0 ? (
					<div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 py-10 text-center px-4">
						<div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary/60 text-muted-foreground mb-3">
							<Users className="h-6 w-6" />
						</div>
						<h3 className="text-sm font-semibold text-foreground">No members yet</h3>
						<p className="text-xs text-muted-foreground max-w-sm mt-1">
							Invite teammates below so they can access this team's projects.
						</p>
					</div>
				) : (
					<div className="rounded-xl border border-border/60 overflow-hidden bg-card/30">
						<div className="md:hidden divide-y divide-border/40">
							{members.map((member) => (
								<div key={member.userId} className="p-3.5 space-y-2.5">
									<div className="flex items-center justify-between gap-2">
										<div className="min-w-0">
											<p className="font-medium text-sm text-foreground truncate">
												{member.displayName || member.username}
											</p>
											<p className="text-[11px] text-muted-foreground font-mono truncate">{member.username}</p>
										</div>
										{renderRoleControl(member)}
									</div>
									<div className="flex items-center justify-between gap-2">
										<p className="text-[11px] text-muted-foreground/80 truncate">
											Joined {formatDateTime(member.joinedAt)}
										</p>
										{renderRemoveButton(member)}
									</div>
								</div>
							))}
						</div>

						<div className="hidden md:block overflow-x-auto">
							<Table className="w-full">
								<TableHeader className="bg-muted/40">
									<TableRow className="border-border/60 hover:bg-transparent">
										<TableHead className="text-xs font-semibold">Member</TableHead>
										<TableHead className="text-xs font-semibold">Email</TableHead>
										<TableHead className="text-xs font-semibold">Role</TableHead>
										<TableHead className="text-xs font-semibold">Joined</TableHead>
										<TableHead className="text-xs font-semibold text-right">Actions</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{members.map((member) => (
										<TableRow key={member.userId} className="border-border/40 hover:bg-muted/20">
											<TableCell className="py-3.5">
												<div className="flex items-center gap-2.5 min-w-0">
													<div className="w-8 h-8 rounded-lg bg-orange-500/10 text-orange-400 flex items-center justify-center font-bold text-[11px] shrink-0">
														{(member.displayName || member.username).charAt(0).toUpperCase()}
													</div>
													<div className="min-w-0">
														<p className="text-xs font-medium text-foreground truncate">
															{member.displayName || member.username}
														</p>
														<p className="text-[11px] text-muted-foreground font-mono truncate">{member.username}</p>
													</div>
												</div>
											</TableCell>
											<TableCell className="text-xs text-muted-foreground py-3.5 max-w-[180px] truncate">
												{member.email || "—"}
											</TableCell>
											<TableCell className="py-3.5">{renderRoleControl(member)}</TableCell>
											<TableCell className="text-xs text-muted-foreground py-3.5">
												{formatDateTime(member.joinedAt)}
											</TableCell>
											<TableCell className="py-3.5">
												<div className="flex items-center justify-end">{renderRemoveButton(member)}</div>
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</div>
					</div>
				)}
			</CardContent>

			<Dialog open={removingMember !== null} onOpenChange={(open) => !open && setRemovingMember(null)}>
				<DialogContent className="sm:max-w-[420px] bg-[#0c0c10] border-red-500/30 text-foreground rounded-2xl shadow-2xl p-5">
					<DialogHeader className="space-y-2">
						<div className="h-10 w-10 rounded-full bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400 mx-auto sm:mx-0">
							<Trash2 className="h-5 w-5" />
						</div>
						<DialogTitle className="text-lg font-bold text-foreground">
							Remove {removingMember?.displayName || removingMember?.username}?
						</DialogTitle>
						<DialogDescription className="text-xs text-muted-foreground leading-relaxed">
							They will immediately lose access to this team and all of its projects. This does not delete their
							account.
						</DialogDescription>
					</DialogHeader>

					{removeError && (
						<p className="text-xs text-red-400 bg-red-500/10 p-2.5 rounded-lg border border-red-500/20">
							{removeError}
						</p>
					)}

					<DialogFooter className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t border-border/40">
						<Button
							variant="ghost"
							onClick={() => setRemovingMember(null)}
							className="h-9 text-xs px-4 rounded-xl hover:bg-muted"
						>
							Cancel
						</Button>
						<Button
							onClick={handleRemove}
							className="bg-red-600 hover:bg-red-700 text-white font-semibold h-9 text-xs px-5 rounded-xl shadow-lg transition-all"
						>
							Remove Member
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</Card>
	);
}
