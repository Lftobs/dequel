import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, History, MailPlus, ShieldCheck, Ticket, Trash2 } from "lucide-react";
import { useState } from "react";
import * as api from "../../api/client";
import { formatDateTime } from "../../lib/utils";
import type { InvitationRole, TeamInvitation } from "../../types";
import { TeamRoleBadge } from "./RoleBadges";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";

interface TeamInvitationsCardProps {
	teamId: string;
	canManage: boolean;
}

const invitationStatus = (invitation: TeamInvitation) => {
	if (invitation.acceptedAt) return "accepted";
	if (new Date(invitation.expiresAt).getTime() <= Date.now()) return "expired";
	return "pending";
};

export function TeamInvitationsCard({ teamId, canManage }: TeamInvitationsCardProps) {
	const queryClient = useQueryClient();
	const [showHistory, setShowHistory] = useState(false);

	const { data: invitations = [], refetch } = useQuery({
		queryKey: ["team-invitations", teamId, showHistory],
		queryFn: () => api.listTeamInvitations(teamId, { all: showHistory }),
		retry: false,
	});

	const [email, setEmail] = useState("");
	const [role, setRole] = useState<InvitationRole>("member");
	const [inviteError, setInviteError] = useState("");
	const [createdToken, setCreatedToken] = useState<{ token: string; expiresAt: string } | null>(null);
	const [copied, setCopied] = useState(false);
	const [revoking, setRevoking] = useState<TeamInvitation | null>(null);
	const [revokeError, setRevokeError] = useState("");

	const inviteMutation = useMutation({
		mutationFn: (data: { email: string; role: InvitationRole }) => api.createTeamInvitation(teamId, data),
		onSuccess: (result) => {
			setCreatedToken({ token: result.token, expiresAt: result.expiresAt });
			setEmail("");
			setInviteError("");
			setCopied(false);
			refetch();
		},
		onError: (err: Error) => setInviteError(err.message || "Failed to create invitation"),
	});

	const handleInvite = (e: React.FormEvent) => {
		e.preventDefault();
		if (!email.trim()) return;
		setInviteError("");
		inviteMutation.mutate({ email: email.trim(), role });
	};

	const registerLink = createdToken ? `${window.location.origin}/register?token=${createdToken.token}` : "";

	const handleCopy = () => {
		if (!registerLink) return;
		navigator.clipboard.writeText(registerLink);
		setCopied(true);
		setTimeout(() => setCopied(false), 2000);
	};

	const handleRevoke = async () => {
		if (!revoking) return;
		setRevokeError("");
		try {
			await api.revokeInvitation(revoking.id);
			setRevoking(null);
			await refetch();
		} catch (err: any) {
			setRevokeError(err.message || "Failed to revoke invitation");
		}
	};

	const pendingCount = invitations.filter((i) => invitationStatus(i) === "pending").length;

	return (
		<Card className="border-border/60 bg-card/60 backdrop-blur-sm shadow-xl overflow-hidden">
			<CardHeader className="border-b border-border/40 pb-5">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
					<div className="flex items-center gap-3">
						<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/10 text-orange-500 ring-1 ring-orange-500/20">
							<MailPlus className="h-5 w-5" />
						</div>
						<div>
							<CardTitle className="text-lg font-semibold text-foreground">Invitations</CardTitle>
							<p className="text-xs text-muted-foreground mt-0.5">
								{canManage
									? "Invite new teammates by sharing a one-time registration link."
									: "Pending and recent invitations for this team."}
							</p>
						</div>
					</div>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setShowHistory((v) => !v)}
						className={`text-xs gap-1.5 self-start sm:self-auto rounded-lg px-3 ${
							showHistory ? "text-orange-400" : "text-muted-foreground"
						}`}
					>
						<History className="h-3.5 w-3.5" />
						{showHistory ? "Hide history" : "Show history"}
					</Button>
				</div>
			</CardHeader>

			<CardContent className="pt-6 space-y-5">
				{createdToken && (
					<div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-5 backdrop-blur-md space-y-3">
						<div className="flex items-center justify-between gap-2">
							<div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
								<ShieldCheck className="h-4 w-4 shrink-0" />
								Invitation Created — Share it now
							</div>
							<Badge variant="success" className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 shrink-0">
								One-time
							</Badge>
						</div>

						<div className="relative flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
							<input
								readOnly
								value={registerLink}
								className="w-full rounded-xl border border-emerald-500/30 bg-black/40 px-4 py-2.5 pr-2 font-mono text-[11px] text-emerald-300 focus:outline-none truncate"
							/>
							<Button
								type="button"
								size="sm"
								onClick={handleCopy}
								className="h-9 bg-emerald-500 hover:bg-emerald-600 text-black font-semibold text-xs px-3 rounded-lg gap-1.5 transition-all shrink-0"
							>
								{copied ? (
									<>
										<Check className="h-3.5 w-3.5" />
										Copied
									</>
								) : (
									<>
										<Copy className="h-3.5 w-3.5" />
										Copy Link
									</>
								)}
							</Button>
						</div>
						<p className="text-[11px] text-emerald-400/80">
							This link expires {formatDateTime(createdToken.expiresAt)} and is shown only once. Anyone with it can
							register and join this team.
						</p>
					</div>
				)}

				{canManage && (
					<form
						onSubmit={handleInvite}
						className="rounded-2xl border border-border/80 bg-background/40 p-4 sm:p-5 space-y-4 shadow-inner"
					>
						<div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
							Invite a teammate
						</div>
						<div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground">Email</label>
								<Input
									type="email"
									placeholder="teammate@example.com"
									value={email}
									onChange={(e) => setEmail(e.target.value)}
									className="bg-card border-border/80 text-xs focus:ring-orange-500/50"
									required
								/>
							</div>
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground">Team role</label>
								<select
									value={role}
									onChange={(e) => setRole(e.target.value as InvitationRole)}
									className="h-9 w-full sm:w-28 rounded-md border border-border/80 bg-card px-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-orange-500/50"
									aria-label="Team role for the invited user"
								>
									<option value="member">member</option>
									<option value="admin">admin</option>
								</select>
							</div>
							<div className="space-y-1.5 flex items-end">
								<Button
									type="submit"
									disabled={inviteMutation.isPending || !email.trim()}
									className="bg-orange-500 hover:bg-orange-600 text-white text-xs font-medium h-9 px-4 w-full sm:w-auto rounded-lg gap-1.5 transition-all"
								>
									<Ticket className="h-3.5 w-3.5" />
									{inviteMutation.isPending ? "Inviting..." : "Create Invite"}
								</Button>
							</div>
						</div>

						{inviteError && (
							<p className="text-xs text-red-400 bg-red-500/10 p-2.5 rounded-lg border border-red-500/20">
								{inviteError}
							</p>
						)}
					</form>
				)}

				{invitations.length === 0 ? (
					<div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 py-10 text-center px-4">
						<div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary/60 text-muted-foreground mb-3">
							<MailPlus className="h-6 w-6" />
						</div>
						<h3 className="text-sm font-semibold text-foreground">
							{showHistory ? "No invitation history" : "No pending invitations"}
						</h3>
						<p className="text-xs text-muted-foreground max-w-sm mt-1">
							{showHistory
								? "Invitations will appear here once created."
								: canManage
									? "Create an invite above to bring a new teammate into this team."
									: "Team owners can invite new teammates here."}
						</p>
					</div>
				) : (
					<div className="rounded-xl border border-border/60 overflow-hidden bg-card/30">
						<div className="divide-y divide-border/40">
							{invitations.map((invitation) => {
								const status = invitationStatus(invitation);
								return (
									<div key={invitation.id} className="flex items-center gap-3 px-4 py-3.5">
										<div className="min-w-0 flex-1">
											<div className="flex flex-wrap items-center gap-2">
												<p className="text-xs font-medium text-foreground truncate">{invitation.email}</p>
												<TeamRoleBadge role={invitation.role} />
												{status === "pending" ? (
													<Badge
														variant="outline"
														className="border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-[10px] uppercase tracking-wider"
													>
														Pending
													</Badge>
												) : status === "accepted" ? (
													<Badge
														variant="outline"
														className="border-zinc-600/40 bg-zinc-500/10 text-zinc-400 text-[10px] uppercase tracking-wider"
													>
														Accepted
													</Badge>
												) : (
													<Badge
														variant="outline"
														className="border-amber-500/30 bg-amber-500/10 text-amber-400 text-[10px] uppercase tracking-wider"
													>
														Expired
													</Badge>
												)}
											</div>
											<p className="text-[11px] text-muted-foreground/80 mt-1 truncate">
												{status === "accepted"
													? `Accepted ${formatDateTime(invitation.acceptedAt)}`
													: `Expires ${formatDateTime(invitation.expiresAt)}`}
												{invitation.invitedByUsername ? ` · invited by ${invitation.invitedByUsername}` : ""}
											</p>
										</div>
										{canManage && status === "pending" && (
											<Button
												variant="ghost"
												size="icon"
												title={`Revoke invitation for ${invitation.email}`}
												className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg shrink-0"
												onClick={() => {
													setRevokeError("");
													setRevoking(invitation);
												}}
											>
												<Trash2 className="h-4 w-4" />
											</Button>
										)}
									</div>
								);
							})}
						</div>
					</div>
				)}

				{!showHistory && pendingCount > 0 && (
					<p className="text-[11px] text-muted-foreground">
						{pendingCount} pending invitation{pendingCount === 1 ? "" : "s"}. Enable history to see accepted and expired
						ones.
					</p>
				)}
			</CardContent>

			<Dialog open={revoking !== null} onOpenChange={(open) => !open && setRevoking(null)}>
				<DialogContent className="sm:max-w-[420px] bg-[#0c0c10] border-red-500/30 text-foreground rounded-2xl shadow-2xl p-5">
					<DialogHeader className="space-y-2">
						<div className="h-10 w-10 rounded-full bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400 mx-auto sm:mx-0">
							<Trash2 className="h-5 w-5" />
						</div>
						<DialogTitle className="text-lg font-bold text-foreground">Revoke Invitation</DialogTitle>
						<DialogDescription className="text-xs text-muted-foreground leading-relaxed">
							The registration link sent to <strong>{revoking?.email}</strong> stops working immediately. They can be
							invited again at any time.
						</DialogDescription>
					</DialogHeader>

					{revokeError && (
						<p className="text-xs text-red-400 bg-red-500/10 p-2.5 rounded-lg border border-red-500/20">
							{revokeError}
						</p>
					)}

					<DialogFooter className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t border-border/40">
						<Button
							variant="ghost"
							onClick={() => setRevoking(null)}
							className="h-9 text-xs px-4 rounded-xl hover:bg-muted"
						>
							Cancel
						</Button>
						<Button
							onClick={handleRevoke}
							className="bg-red-600 hover:bg-red-700 text-white font-semibold h-9 text-xs px-5 rounded-xl shadow-lg transition-all"
						>
							Revoke Invitation
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</Card>
	);
}
