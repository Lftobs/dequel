import { Boxes } from "lucide-react";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import * as api from "../../../api/client";
import { Button } from "../../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog";
import { Input } from "../../ui/input";

interface CreateEnvironmentDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	projectId: string;
	onCreated: (slug: string) => void;
}

const deriveSlugPreview = (value: string) =>
	value
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 63);

export function CreateEnvironmentDialog({ open, onOpenChange, projectId, onCreated }: CreateEnvironmentDialogProps) {
	const [name, setName] = useState("");
	const [branch, setBranch] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const queryClient = useQueryClient();

	const handleOpenChange = (next: boolean) => {
		if (next) {
			setName("");
			setBranch("");
			setError(null);
		}
		onOpenChange(next);
	};

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim() || saving) return;
		setSaving(true);
		setError(null);
		try {
			const environment = await api.createEnvironment(projectId, {
				name: name.trim(),
				branch: branch.trim() || undefined,
			});
			await queryClient.invalidateQueries({ queryKey: ["project", projectId] });
			handleOpenChange(false);
			onCreated(environment.slug);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to create environment");
		} finally {
			setSaving(false);
		}
	};

	const slugPreview = deriveSlugPreview(name);

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogContent className="sm:max-w-[440px] bg-card border-border text-foreground rounded-2xl shadow-2xl">
				<DialogHeader>
					<DialogTitle className="text-lg font-bold text-foreground flex items-center gap-2">
						<Boxes className="h-5 w-5 text-amber-500" />
						New Environment
					</DialogTitle>
					<DialogDescription className="text-xs text-muted-foreground">
						Environments scope deployments, environment variables, and domains. Each one deploys independently.
					</DialogDescription>
				</DialogHeader>

				<form onSubmit={handleSubmit} className="space-y-4 pt-2">
					{error && (
						<div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs">{error}</div>
					)}

					<div className="grid gap-1.5">
						<label
							htmlFor="environment-name"
							className="text-xs font-semibold text-muted-foreground uppercase tracking-wider"
						>
							Name
						</label>
						<Input
							id="environment-name"
							placeholder="e.g. Staging"
							value={name}
							onChange={(e) => setName(e.target.value)}
							className="h-9 bg-[#0d0d11] border-input focus:ring-1 focus:ring-primary text-xs font-semibold rounded-lg"
							required
							autoFocus
						/>
						{slugPreview && (
							<div className="text-[11px] text-muted-foreground">
								Slug: <span className="font-mono text-zinc-300">{slugPreview}</span>
							</div>
						)}
					</div>

					<div className="grid gap-1.5">
						<label
							htmlFor="environment-branch"
							className="text-xs font-semibold text-muted-foreground uppercase tracking-wider"
						>
							Branch Override (Optional)
						</label>
						<Input
							id="environment-branch"
							placeholder="Defaults to the project branch"
							value={branch}
							onChange={(e) => setBranch(e.target.value)}
							className="h-9 bg-[#0d0d11] border-input focus:ring-1 focus:ring-primary text-xs font-mono rounded-lg"
						/>
						<div className="text-[11px] text-muted-foreground">
							Deploys from this environment use this branch by default.
						</div>
					</div>

					<div className="flex justify-end gap-2 pt-2 border-t border-border/40">
						<Button
							type="button"
							variant="ghost"
							onClick={() => handleOpenChange(false)}
							className="h-9 text-xs px-4 rounded-lg hover:bg-[#1a1a21]"
							disabled={saving}
						>
							Cancel
						</Button>
						<Button
							type="submit"
							disabled={saving || !name.trim()}
							className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold h-9 text-xs px-5 rounded-lg shadow-lg hover:shadow-primary/20 transition-all"
						>
							{saving ? "Creating..." : "Create Environment"}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
