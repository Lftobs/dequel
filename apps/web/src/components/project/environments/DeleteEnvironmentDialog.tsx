import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import * as api from "../../../api/client";
import type { Environment } from "../../../types";
import { Button } from "../../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog";

interface DeleteEnvironmentDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	projectId: string;
	environment: Environment | null;
	onDeleted: () => void;
}

export function DeleteEnvironmentDialog({
	open,
	onOpenChange,
	projectId,
	environment,
	onDeleted,
}: DeleteEnvironmentDialogProps) {
	const [error, setError] = useState<string | null>(null);
	const [deleting, setDeleting] = useState(false);
	const queryClient = useQueryClient();

	const handleOpenChange = (next: boolean) => {
		if (next) setError(null);
		onOpenChange(next);
	};

	const handleConfirm = async () => {
		if (!environment || deleting) return;
		setDeleting(true);
		setError(null);
		try {
			await api.deleteEnvironment(environment.id);
			await queryClient.invalidateQueries({ queryKey: ["project", projectId] });
			await queryClient.invalidateQueries({ queryKey: ["deployments"] });
			await queryClient.invalidateQueries({ queryKey: ["env-vars"] });
			await queryClient.invalidateQueries({ queryKey: ["domains"] });
			onOpenChange(false);
			onDeleted();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to delete environment");
		} finally {
			setDeleting(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogContent className="sm:max-w-[440px] bg-card border-border text-foreground rounded-2xl shadow-2xl">
				<DialogHeader>
					<DialogTitle className="text-lg font-bold text-foreground">Delete Environment</DialogTitle>
					<DialogDescription className="text-xs text-muted-foreground mt-1">
						Delete the <span className="font-semibold text-foreground">{environment?.name}</span> environment? Its
						deployments, environment variables, and domains will be deleted as well. This action cannot be undone.
					</DialogDescription>
				</DialogHeader>

				{error && (
					<div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs">{error}</div>
				)}

				<DialogFooter className="gap-2 border-t border-border/40 pt-4">
					<Button
						variant="ghost"
						onClick={() => handleOpenChange(false)}
						className="h-9 text-xs px-4 rounded-lg hover:bg-[#1a1a21]"
						disabled={deleting}
					>
						Cancel
					</Button>
					<Button
						onClick={handleConfirm}
						disabled={deleting}
						className="bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold h-9 text-xs px-5 rounded-lg transition-all"
					>
						{deleting ? "Deleting..." : "Delete Environment"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
