import { KeyRound, Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import { formatDate } from "../../../lib/utils";
import type { GrantInput, GrantRole, InstanceUser, ResourceGrant } from "../../../types";
import { Button } from "../../ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../ui/card";
import { Input } from "../../ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../ui/table";

const GRANT_ROLES: GrantRole[] = ["admin", "developer", "viewer"];

const ROLE_HINTS: Record<GrantRole, string> = {
	admin: "Full control of this resource, including grants",
	developer: "Deploy and configure, no access management",
	viewer: "Read-only access",
};

interface GrantsCardProps {
	title: string;
	description: string;
	emptyLabel: string;
	grants: ResourceGrant[];
	users?: InstanceUser[];
	usersUnavailable?: boolean;
	onReplace: (grants: GrantInput[]) => Promise<void>;
}

export function GrantsCard({
	title,
	description,
	emptyLabel,
	grants,
	users,
	usersUnavailable,
	onReplace,
}: GrantsCardProps) {
	const [error, setError] = useState("");
	const [busyUserId, setBusyUserId] = useState<string | null>(null);
	const [pickerUserId, setPickerUserId] = useState("");
	const [manualUserId, setManualUserId] = useState("");
	const [pickerRole, setPickerRole] = useState<GrantRole>("viewer");
	const [adding, setAdding] = useState(false);

	const grantedUserIds = new Set(grants.map((grant) => grant.userId));
	const candidates = (users ?? []).filter((user) => !grantedUserIds.has(user.id) && !user.disabledAt);

	const runReplace = async (next: GrantInput[], busyId: string | null): Promise<boolean> => {
		setError("");
		setBusyUserId(busyId);
		try {
			await onReplace(next);
			return true;
		} catch (err: any) {
			setError(err.message || "Failed to update grants");
			return false;
		} finally {
			setBusyUserId(null);
		}
	};

	const toInputs = (list: ResourceGrant[]): GrantInput[] =>
		list.map((grant) => ({ userId: grant.userId, role: grant.role }));

	const handleRoleChange = (userId: string, role: GrantRole) =>
		runReplace(toInputs(grants.map((grant) => (grant.userId === userId ? { ...grant, role } : grant))), userId);

	const handleRemove = (userId: string) =>
		runReplace(toInputs(grants.filter((grant) => grant.userId !== userId)), userId);

	const handleAdd = async (e: React.FormEvent) => {
		e.preventDefault();
		const userId = usersUnavailable ? manualUserId.trim() : pickerUserId;
		if (!userId) return;
		setAdding(true);
		const ok = await runReplace([...toInputs(grants), { userId, role: pickerRole }], null);
		setAdding(false);
		if (!ok) return;
		if (usersUnavailable) setManualUserId("");
		else setPickerUserId("");
	};

	const selectClass =
		"h-8 w-full sm:w-28 rounded-md border border-border/80 bg-card px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-orange-500/50 disabled:opacity-50";

	const renderRoleSelect = (grant: ResourceGrant) => (
		<select
			value={grant.role}
			disabled={busyUserId === grant.userId}
			onChange={(e) => handleRoleChange(grant.userId, e.target.value as GrantRole)}
			className={selectClass}
			aria-label={`Role for ${grant.username}`}
		>
			{GRANT_ROLES.map((role) => (
				<option key={role} value={role}>
					{role}
				</option>
			))}
		</select>
	);

	const renderRemoveButton = (grant: ResourceGrant) => (
		<Button
			variant="ghost"
			size="icon"
			title={`Revoke access for ${grant.username}`}
			disabled={busyUserId === grant.userId}
			onClick={() => handleRemove(grant.userId)}
			className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg shrink-0"
		>
			<Trash2 className="h-4 w-4" />
		</Button>
	);

	return (
		<Card className="border-border/60 bg-card/60 backdrop-blur-sm shadow-xl overflow-hidden">
			<CardHeader className="border-b border-border/40 pb-5">
				<div className="flex items-center gap-3">
					<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/10 text-orange-500 ring-1 ring-orange-500/20">
						<KeyRound className="h-5 w-5" />
					</div>
					<div>
						<CardTitle className="text-lg font-semibold text-foreground">{title}</CardTitle>
						<p className="text-xs text-muted-foreground mt-0.5">{description}</p>
					</div>
				</div>
			</CardHeader>

			<CardContent className="pt-6 space-y-4">
				<form
					onSubmit={handleAdd}
					className="rounded-2xl border border-border/80 bg-background/40 p-4 space-y-3 shadow-inner"
				>
					<div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Grant access</div>
					<div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
						{usersUnavailable ? (
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground">User ID</label>
								<Input
									placeholder="Paste a user id"
									value={manualUserId}
									onChange={(e) => setManualUserId(e.target.value)}
									className="bg-card border-border/80 text-xs focus:ring-orange-500/50 font-mono"
								/>
							</div>
						) : (
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground">User</label>
								<select
									value={pickerUserId}
									onChange={(e) => setPickerUserId(e.target.value)}
									className="h-9 w-full rounded-md border border-border/80 bg-card px-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-orange-500/50"
									aria-label="User to grant"
								>
									<option value="">Select a user...</option>
									{candidates.map((user) => (
										<option key={user.id} value={user.id}>
											{user.displayName ? `${user.displayName} (${user.username})` : user.username}
										</option>
									))}
								</select>
							</div>
						)}
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground">Role</label>
							<select
								value={pickerRole}
								onChange={(e) => setPickerRole(e.target.value as GrantRole)}
								className="h-9 w-full sm:w-28 rounded-md border border-border/80 bg-card px-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-orange-500/50"
								aria-label="Grant role"
							>
								{GRANT_ROLES.map((role) => (
									<option key={role} value={role}>
										{role}
									</option>
								))}
							</select>
						</div>
						<div className="space-y-1.5 flex items-end">
							<Button
								type="submit"
								disabled={adding || (usersUnavailable ? !manualUserId.trim() : !pickerUserId)}
								className="bg-orange-500 hover:bg-orange-600 text-white text-xs font-medium h-9 px-4 w-full sm:w-auto rounded-lg gap-1.5 transition-all"
							>
								<UserPlus className="h-3.5 w-3.5" />
								{adding ? "Adding..." : "Add Grant"}
							</Button>
						</div>
					</div>
					<p className="text-[10px] text-muted-foreground">
						{pickerRole in ROLE_HINTS ? ROLE_HINTS[pickerRole] : ""}
						{usersUnavailable ? " User list unavailable for your role; enter the user id directly." : ""}
					</p>
				</form>

				{error && (
					<p className="text-xs text-red-400 bg-red-500/10 p-2.5 rounded-lg border border-red-500/20">{error}</p>
				)}

				{grants.length === 0 ? (
					<div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 py-10 text-center px-4">
						<div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary/60 text-muted-foreground mb-3">
							<KeyRound className="h-6 w-6" />
						</div>
						<h3 className="text-sm font-semibold text-foreground">No direct grants</h3>
						<p className="text-xs text-muted-foreground max-w-sm mt-1">{emptyLabel}</p>
					</div>
				) : (
					<div className="rounded-xl border border-border/60 overflow-hidden bg-card/30">
						<div className="md:hidden divide-y divide-border/40">
							{grants.map((grant) => (
								<div key={grant.id} className="p-3.5 space-y-2.5">
									<div className="flex items-center justify-between gap-2">
										<div className="min-w-0">
											<p className="text-sm font-medium text-foreground truncate">
												{grant.displayName || grant.username}
											</p>
											<p className="text-[11px] text-muted-foreground font-mono truncate">{grant.username}</p>
										</div>
										{renderRoleSelect(grant)}
									</div>
									<div className="flex items-center justify-between gap-2">
										<p className="text-[11px] text-muted-foreground/80">Granted {formatDate(grant.createdAt)}</p>
										{renderRemoveButton(grant)}
									</div>
								</div>
							))}
						</div>

						<div className="hidden md:block overflow-x-auto">
							<Table className="w-full">
								<TableHeader className="bg-muted/40">
									<TableRow className="border-border/60 hover:bg-transparent">
										<TableHead className="text-xs font-semibold">User</TableHead>
										<TableHead className="text-xs font-semibold">Role</TableHead>
										<TableHead className="text-xs font-semibold">Granted</TableHead>
										<TableHead className="text-xs font-semibold text-right">Actions</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{grants.map((grant) => (
										<TableRow key={grant.id} className="border-border/40 hover:bg-muted/20">
											<TableCell className="py-3.5">
												<div className="flex items-center gap-2.5 min-w-0">
													<div className="w-8 h-8 rounded-lg bg-orange-500/10 text-orange-400 flex items-center justify-center font-bold text-[11px] shrink-0">
														{(grant.displayName || grant.username).charAt(0).toUpperCase()}
													</div>
													<div className="min-w-0">
														<p className="text-xs font-medium text-foreground truncate">
															{grant.displayName || grant.username}
														</p>
														<p className="text-[11px] text-muted-foreground font-mono truncate">{grant.username}</p>
													</div>
												</div>
											</TableCell>
											<TableCell className="py-3.5">{renderRoleSelect(grant)}</TableCell>
											<TableCell className="text-xs text-muted-foreground py-3.5">
												{formatDate(grant.createdAt)}
											</TableCell>
											<TableCell className="py-3.5">
												<div className="flex items-center justify-end">{renderRemoveButton(grant)}</div>
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</div>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
