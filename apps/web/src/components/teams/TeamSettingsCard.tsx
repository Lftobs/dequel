import { useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Pencil, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import * as api from "../../api/client";
import { useQueryClient } from "@tanstack/react-query";
import type { Team } from "../../types";
import { Button } from "../ui/button";
import { Card, CardContent } from "../ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";

interface TeamSettingsCardProps {
	team: Team;
}

export function TeamSettingsCard({ team }: TeamSettingsCardProps) {
	const navigate = useNavigate();
	const queryClient = useQueryClient();

	const [name, setName] = useState(team.name);
	const [saving, setSaving] = useState(false);
	const [renameError, setRenameError] = useState("");
	const [renamed, setRenamed] = useState(false);

	useEffect(() => {
		setName(team.name);
	}, [team.name, team.id]);

	const [deleteOpen, setDeleteOpen] = useState(false);
	const [confirmNameInput, setConfirmNameInput] = useState("");
	const [deleteError, setDeleteError] = useState("");
	const [deleting, setDeleting] = useState(false);

	const handleRename = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim() || name.trim() === team.name) return;
		setSaving(true);
		setRenameError("");
		setRenamed(false);
		try {
			await api.updateTeam(team.id, { name: name.trim() });
			await queryClient.invalidateQueries({ queryKey: ["team", team.id] });
			await queryClient.invalidateQueries({ queryKey: ["teams"] });
			setRenamed(true);
			setTimeout(() => setRenamed(false), 3000);
		} catch (err: any) {
			setRenameError(err.message || "Failed to rename team");
		} finally {
			setSaving(false);
		}
	};

	const openDeleteDialog = () => {
		setConfirmNameInput("");
		setDeleteError("");
		setDeleteOpen(true);
	};

	const handleDelete = async () => {
		setDeleteError("");
		setDeleting(true);
		try {
			await api.deleteTeam(team.id);
			setDeleteOpen(false);
			await queryClient.invalidateQueries({ queryKey: ["teams"] });
			navigate({ to: "/teams" });
		} catch (err: any) {
			setDeleteError(err.message || "Failed to delete team");
		} finally {
			setDeleting(false);
		}
	};

	return (
		<Card className="border-border/60 bg-card/60 backdrop-blur-sm shadow-xl overflow-hidden">
			<CardContent className="p-6 space-y-6">
				<form onSubmit={handleRename} className="space-y-4">
					<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-[#222227]">
						<div>
							<h3 className="text-zinc-200 font-bold text-base">Team Settings</h3>
							<p className="text-zinc-500 text-xs mt-1">Rename the team without affecting its members or projects.</p>
						</div>
						<div className="flex items-center gap-3">
							{renamed && <div className="text-xs text-emerald-400 font-medium">Team renamed</div>}
							<Button
								type="submit"
								disabled={saving || !name.trim() || name.trim() === team.name}
								className="bg-orange-500 hover:bg-orange-600 disabled:bg-orange-500/50 text-white font-semibold text-xs h-9 px-4 rounded-lg flex items-center justify-center gap-1.5 transition-all shadow-md active:scale-95 w-full sm:w-auto"
							>
								<Save className="h-3.5 w-3.5" />
								{saving ? "Saving..." : "Save Name"}
							</Button>
						</div>
					</div>

					<div className="grid gap-4 sm:grid-cols-2">
						<div className="space-y-1.5">
							<label className="font-semibold text-xs text-zinc-400">Team Name</label>
							<div className="flex items-center gap-2">
								<Pencil className="h-3.5 w-3.5 text-zinc-600 shrink-0 hidden sm:block" />
								<Input
									value={name}
									onChange={(e) => setName(e.target.value)}
									className="bg-[#141418] border-[#222227] focus:border-orange-500 text-zinc-200 text-xs h-9 rounded-lg"
									required
								/>
							</div>
						</div>
						<div className="space-y-1.5">
							<label className="font-semibold text-xs text-zinc-400">Slug</label>
							<Input
								readOnly
								value={team.slug}
								className="bg-[#141418]/50 border-[#222227] text-zinc-500 text-xs h-9 rounded-lg font-mono"
							/>
						</div>
					</div>

					{renameError && (
						<p className="text-xs text-red-400 bg-red-500/10 p-2.5 rounded-lg border border-red-500/20">
							{renameError}
						</p>
					)}
				</form>

				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-[#222227]">
					<div className="flex items-start gap-3">
						<div className="p-2 rounded-lg bg-red-500/10 text-red-400 border border-red-500/20 shrink-0">
							<AlertTriangle className="h-4 w-4" />
						</div>
						<div>
							<h3 className="text-zinc-200 font-bold text-base">Delete Team</h3>
							<p className="text-zinc-500 text-xs mt-1 leading-relaxed">
								Permanently removes the team, its memberships, and any pending invitations. Teams that still own
								projects cannot be deleted.
							</p>
						</div>
					</div>
					<Button
						variant="destructive"
						onClick={openDeleteDialog}
						className="bg-red-600 hover:bg-red-700 text-white font-semibold text-xs h-9 px-4 rounded-lg flex items-center justify-center gap-1.5 transition-all shadow-md active:scale-95 shrink-0 w-full sm:w-auto"
					>
						<Trash2 className="h-3.5 w-3.5" />
						Delete Team
					</Button>
				</div>
			</CardContent>

			<Dialog open={deleteOpen} onOpenChange={(v) => !v && setDeleteOpen(false)}>
				<DialogContent className="sm:max-w-[440px] bg-[#0c0c10] border-red-500/30 text-foreground rounded-2xl shadow-2xl p-5">
					<DialogHeader className="space-y-2">
						<div className="h-10 w-10 rounded-full bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400 mx-auto sm:mx-0">
							<AlertTriangle className="h-5 w-5" />
						</div>
						<DialogTitle className="text-lg font-bold text-foreground">
							Delete Team &ldquo;{team.name}&rdquo;?
						</DialogTitle>
						<DialogDescription className="text-xs text-muted-foreground leading-relaxed">
							This action is <strong className="text-red-400">permanent and irreversible</strong>. All members lose
							their team access and pending invitations are revoked. Projects owned by this team must be reassigned
							first.
						</DialogDescription>
					</DialogHeader>

					<div className="space-y-3 py-2">
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-muted-foreground">
								To confirm, please type <strong className="text-foreground select-all">{team.name}</strong> below:
							</label>
							<Input
								placeholder={team.name}
								value={confirmNameInput}
								onChange={(e) => setConfirmNameInput(e.target.value)}
								className="h-9 text-xs bg-background/60 border-border font-medium"
							/>
						</div>

						{deleteError && (
							<p className="text-xs text-red-400 bg-red-500/10 p-2.5 rounded-lg border border-red-500/20">
								{deleteError}
							</p>
						)}
					</div>

					<DialogFooter className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t border-border/40">
						<Button
							variant="ghost"
							onClick={() => setDeleteOpen(false)}
							disabled={deleting}
							className="h-9 text-xs px-4 rounded-xl hover:bg-[#1a1a21]"
						>
							Cancel
						</Button>
						<Button
							variant="destructive"
							onClick={handleDelete}
							disabled={deleting || confirmNameInput.trim() !== team.name}
							className="bg-red-600 hover:bg-red-700 text-white font-semibold h-9 text-xs px-5 rounded-xl shadow-lg transition-all"
						>
							{deleting ? "Deleting..." : "I understand, delete team"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</Card>
	);
}
