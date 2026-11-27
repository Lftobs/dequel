import { useQuery } from "@tanstack/react-query";
import { Ban, KeyRound, Play, ShieldCheck, Users } from "lucide-react";
import { useState } from "react";
import * as api from "../../api/client";
import { formatDate } from "../../lib/utils";
import type { InstanceRole, InstanceUser } from "../../types";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";

interface UsersTableProps {
	currentUserId?: string;
}

const ROLE_LABEL: Record<InstanceRole, string> = {
	owner: "owner",
	admin: "admin",
	member: "member",
};

export function UsersTable({ currentUserId }: UsersTableProps) {
	const { data: users = [], refetch } = useQuery({
		queryKey: ["users"],
		queryFn: () => api.listUsers(),
		retry: false,
	});

	const [actionError, setActionError] = useState("");
	const [busyId, setBusyId] = useState<string | null>(null);

	const handleRoleChange = async (id: string, instanceRole: InstanceRole) => {
		setActionError("");
		setBusyId(id);
		try {
			await api.updateUser(id, { instanceRole });
			await refetch();
		} catch (err: any) {
			setActionError(err.message || "Failed to update role");
		} finally {
			setBusyId(null);
		}
	};

	const handleToggleDisabled = async (user: InstanceUser) => {
		setActionError("");
		setBusyId(user.id);
		try {
			await api.updateUser(user.id, { disabled: !user.disabledAt });
			await refetch();
		} catch (err: any) {
			setActionError(err.message || "Failed to update user");
		} finally {
			setBusyId(null);
		}
	};

	const roleSelectClass =
		"h-8 w-full sm:w-28 rounded-md border border-border/80 bg-card px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-orange-500/50 disabled:opacity-50";

	const renderRoleControl = (user: InstanceUser) => (
		<select
			value={user.instanceRole}
			disabled={busyId === user.id}
			onChange={(e) => handleRoleChange(user.id, e.target.value as InstanceRole)}
			className={roleSelectClass}
			aria-label={`Instance role for ${user.username}`}
		>
			{(Object.keys(ROLE_LABEL) as InstanceRole[]).map((role) => (
				<option key={role} value={role}>
					{ROLE_LABEL[role]}
				</option>
			))}
		</select>
	);

	const renderProviderBadge = (user: InstanceUser) =>
		user.authProvider === "local" ? (
			<Badge
				variant="outline"
				className="border-blue-500/30 bg-blue-500/10 text-blue-400 text-[10px] uppercase tracking-wider"
			>
				Local
			</Badge>
		) : (
			<Badge
				variant="outline"
				className="border-zinc-600/40 bg-zinc-500/10 text-zinc-400 text-[10px] uppercase tracking-wider"
			>
				PAM
			</Badge>
		);

	const renderStatus = (user: InstanceUser) => {
		const isSelf = user.id === currentUserId;
		if (user.disabledAt) {
			return (
				<div className="flex items-center gap-2">
					<Badge
						variant="outline"
						className="border-rose-500/30 bg-rose-500/10 text-rose-400 text-[10px] uppercase tracking-wider"
					>
						Disabled
					</Badge>
					<Button
						variant="ghost"
						size="icon"
						title="Enable user"
						disabled={busyId === user.id}
						onClick={() => handleToggleDisabled(user)}
						className="h-8 w-8 text-muted-foreground hover:text-emerald-400 hover:bg-emerald-500/10 rounded-lg"
					>
						<Play className="h-4 w-4" />
					</Button>
				</div>
			);
		}
		return (
			<div className="flex items-center gap-2">
				<Badge
					variant="outline"
					className="border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-[10px] uppercase tracking-wider"
				>
					Active
				</Badge>
				<Button
					variant="ghost"
					size="icon"
					title={isSelf ? "You cannot disable your own account" : "Disable user"}
					disabled={busyId === user.id || isSelf}
					onClick={() => handleToggleDisabled(user)}
					className="h-8 w-8 text-muted-foreground hover:text-amber-400 hover:bg-amber-500/10 rounded-lg"
				>
					<Ban className="h-4 w-4" />
				</Button>
			</div>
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
						<CardTitle className="text-lg font-semibold text-foreground">Instance Users</CardTitle>
						<p className="text-xs text-muted-foreground mt-0.5">
							Every account on this instance, its provider, and its instance-wide role.
						</p>
					</div>
				</div>
			</CardHeader>

			<CardContent className="pt-6 space-y-4">
				{actionError && (
					<p className="text-xs text-red-400 bg-red-500/10 p-2.5 rounded-lg border border-red-500/20">{actionError}</p>
				)}

				{users.length === 0 ? (
					<div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 py-12 text-center px-4">
						<div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary/60 text-muted-foreground mb-3">
							<Users className="h-6 w-6" />
						</div>
						<h3 className="text-sm font-semibold text-foreground">No users yet</h3>
						<p className="text-xs text-muted-foreground max-w-sm mt-1">
							Users appear here after their first sign-in or when they register from a team invitation.
						</p>
					</div>
				) : (
					<div className="rounded-xl border border-border/60 overflow-hidden bg-card/30">
						<div className="md:hidden divide-y divide-border/40">
							{users.map((user) => (
								<div key={user.id} className="p-3.5 space-y-2.5">
									<div className="flex items-center justify-between gap-2">
										<div className="min-w-0">
											<div className="flex items-center gap-2">
												<p className="font-medium text-sm text-foreground truncate">
													{user.displayName || user.username}
												</p>
												{renderProviderBadge(user)}
											</div>
											<p className="text-[11px] text-muted-foreground font-mono truncate">
												{user.username}
												{user.id === currentUserId ? " (you)" : ""}
											</p>
										</div>
										{renderRoleControl(user)}
									</div>
									<div className="flex items-center justify-between gap-2">
										<div className="flex items-center gap-2 min-w-0">
											{renderStatus(user)}
											<span className="text-[11px] text-muted-foreground/80 truncate">
												{user.teamCount} team{user.teamCount === 1 ? "" : "s"}
											</span>
										</div>
										<p className="text-[11px] text-muted-foreground/70 shrink-0">{formatDate(user.createdAt)}</p>
									</div>
								</div>
							))}
						</div>

						<div className="hidden md:block overflow-x-auto">
							<Table className="w-full">
								<TableHeader className="bg-muted/40">
									<TableRow className="border-border/60 hover:bg-transparent">
										<TableHead className="text-xs font-semibold">User</TableHead>
										<TableHead className="text-xs font-semibold">Email</TableHead>
										<TableHead className="text-xs font-semibold">Provider</TableHead>
										<TableHead className="text-xs font-semibold">Instance Role</TableHead>
										<TableHead className="text-xs font-semibold">Status</TableHead>
										<TableHead className="text-xs font-semibold">Teams</TableHead>
										<TableHead className="text-xs font-semibold">Joined</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{users.map((user) => (
										<TableRow key={user.id} className="border-border/40 hover:bg-muted/20">
											<TableCell className="py-3.5">
												<div className="flex items-center gap-2.5 min-w-0">
													<div className="w-8 h-8 rounded-lg bg-orange-500/10 text-orange-400 flex items-center justify-center font-bold text-[11px] shrink-0">
														{(user.displayName || user.username).charAt(0).toUpperCase()}
													</div>
													<div className="min-w-0">
														<p className="text-xs font-medium text-foreground truncate">
															{user.displayName || user.username}
															{user.id === currentUserId ? (
																<span className="text-muted-foreground font-normal"> (you)</span>
															) : null}
														</p>
														<p className="text-[11px] text-muted-foreground font-mono truncate">{user.username}</p>
													</div>
												</div>
											</TableCell>
											<TableCell className="text-xs text-muted-foreground py-3.5 max-w-[180px] truncate">
												{user.email || "—"}
											</TableCell>
											<TableCell className="py-3.5">{renderProviderBadge(user)}</TableCell>
											<TableCell className="py-3.5">{renderRoleControl(user)}</TableCell>
											<TableCell className="py-3.5">{renderStatus(user)}</TableCell>
											<TableCell className="text-xs text-muted-foreground py-3.5">{user.teamCount}</TableCell>
											<TableCell className="text-xs text-muted-foreground py-3.5">
												{formatDate(user.createdAt)}
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</div>
					</div>
				)}

				<div className="grid gap-3 sm:grid-cols-2 pt-1">
					<div className="rounded-2xl border border-border/40 bg-background/30 p-4 space-y-1.5">
						<h4 className="text-xs font-semibold text-foreground flex items-center gap-2">
							<ShieldCheck className="h-4 w-4 text-emerald-400" />
							Role Semantics
						</h4>
						<p className="text-[11px] text-muted-foreground leading-relaxed">
							Owners and admins manage servers, settings, users, and all projects. Members only see projects their team
							or grants give them.
						</p>
					</div>
					<div className="rounded-2xl border border-border/40 bg-background/30 p-4 space-y-1.5">
						<h4 className="text-xs font-semibold text-foreground flex items-center gap-2">
							<KeyRound className="h-4 w-4 text-orange-400" />
							Providers
						</h4>
						<p className="text-[11px] text-muted-foreground leading-relaxed">
							PAM users authenticate against the host and appear after their first sign-in. Local users registered from
							an invitation always have a password here.
						</p>
					</div>
				</div>
			</CardContent>
		</Card>
	);
}
