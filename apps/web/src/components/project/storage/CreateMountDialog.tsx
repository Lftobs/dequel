import type React from "react";
import { useState } from "react";
import * as api from "../../../api/client";
import type { Environment, Mount, MountType } from "../../../types";
import { Button } from "../../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog";
import { Input } from "../../ui/input";

interface CreateMountDialogProps {
	projectId: string;
	environments: Environment[];
	defaultEnvironmentId: string | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onCreated: () => void;
}

const MOUNT_TYPES: { value: MountType; label: string; hint: string }[] = [
	{ value: "volume", label: "Volume", hint: "Named Docker volume managed by Dequel" },
	{ value: "bind", label: "Bind", hint: "Host directory mounted into the container" },
	{ value: "file", label: "File", hint: "Inline content written node-side, mounted read-only" },
];

const inputClass =
	"flex h-10 w-full rounded-lg border border-input bg-[#0d0d11] px-3 py-2 text-sm shadow-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent";

export function CreateMountDialog({
	projectId,
	environments,
	defaultEnvironmentId,
	open,
	onOpenChange,
	onCreated,
}: CreateMountDialogProps) {
	const [type, setType] = useState<MountType>("volume");
	const [name, setName] = useState("");
	const [targetPath, setTargetPath] = useState("");
	const [hostPath, setHostPath] = useState("");
	const [content, setContent] = useState("");
	const [environmentId, setEnvironmentId] = useState<string>(defaultEnvironmentId ?? "");
	const [error, setError] = useState<string | null>(null);
	const [submitting, setSubmitting] = useState(false);

	const reset = () => {
		setType("volume");
		setName("");
		setTargetPath("");
		setHostPath("");
		setContent("");
		setEnvironmentId(defaultEnvironmentId ?? "");
		setError(null);
	};

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim() || !targetPath.trim()) return;
		if (type === "bind" && !hostPath.trim()) return;
		if (type === "file" && !content.trim()) return;
		setSubmitting(true);
		setError(null);
		try {
			await api.createMount(projectId, {
				name: name.trim(),
				type,
				targetPath: targetPath.trim(),
				hostPath: type === "bind" ? hostPath.trim() : null,
				content: type === "file" ? content : null,
				environmentId: environmentId || null,
			});
			reset();
			onOpenChange(false);
			onCreated();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to create mount");
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) reset();
				onOpenChange(next);
			}}
		>
			<DialogContent className="sm:max-w-[480px] bg-card border-border text-foreground rounded-2xl shadow-2xl max-h-[90vh] overflow-y-auto">
				<DialogHeader>
					<DialogTitle className="text-lg font-bold text-foreground">Add Mount</DialogTitle>
					<DialogDescription className="text-xs text-muted-foreground">
						Attach storage to the container at deploy time. Redeploy to apply new mounts.
					</DialogDescription>
				</DialogHeader>
				<form onSubmit={submit} className="space-y-4 pt-2">
					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Type</label>
						<div className="grid grid-cols-3 gap-2">
							{MOUNT_TYPES.map((option) => (
								<button
									key={option.value}
									type="button"
									onClick={() => setType(option.value)}
									className={`px-3 py-2.5 rounded-lg border text-xs font-semibold transition-all ${
										type === option.value
											? "border-primary/60 bg-primary/10 text-primary"
											: "border-border bg-[#0d0d11] text-muted-foreground hover:text-foreground hover:border-primary/30"
									}`}
								>
									{option.label}
								</button>
							))}
						</div>
						<p className="text-[11px] text-muted-foreground leading-relaxed">
							{MOUNT_TYPES.find((option) => option.value === type)?.hint}
						</p>
					</div>

					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Name</label>
						<Input
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder="uploads"
							required
							className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm rounded-lg"
						/>
					</div>

					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
							Target Path (inside container)
						</label>
						<Input
							value={targetPath}
							onChange={(e) => setTargetPath(e.target.value)}
							placeholder="/app/uploads"
							required
							className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm font-mono rounded-lg"
						/>
						<p className="text-[11px] text-muted-foreground leading-relaxed">Must be absolute, without .. segments.</p>
					</div>

					{type === "bind" && (
						<div className="grid gap-2">
							<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
								Host Path (on the node)
							</label>
							<Input
								value={hostPath}
								onChange={(e) => setHostPath(e.target.value)}
								placeholder="/srv/data/uploads"
								required
								className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm font-mono rounded-lg"
							/>
							<p className="text-[11px] text-muted-foreground leading-relaxed">
								Checked on the node before the container starts. Bind mounts are refused on agent nodes.
							</p>
						</div>
					)}

					{type === "file" && (
						<div className="grid gap-2">
							<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
								File Content
							</label>
							<textarea
								value={content}
								onChange={(e) => setContent(e.target.value)}
								placeholder="key: value"
								required
								rows={6}
								className="flex w-full rounded-lg border border-input bg-[#0d0d11] px-3 py-2 text-sm font-mono shadow-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent resize-y"
							/>
						</div>
					)}

					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Environment</label>
						<select value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)} className={inputClass}>
							<option value="">All environments</option>
							{environments.map((env) => (
								<option key={env.id} value={env.id}>
									{env.name}
								</option>
							))}
						</select>
						<p className="text-[11px] text-muted-foreground leading-relaxed">
							Scoped mounts only deploy in their environment.
						</p>
					</div>

					{error && <p className="text-xs text-destructive font-medium">{error}</p>}

					<div className="flex justify-end gap-2 pt-2">
						<Button
							type="button"
							variant="ghost"
							onClick={() => {
								reset();
								onOpenChange(false);
							}}
							className="h-10 text-xs px-4 rounded-xl hover:bg-[#1a1a21]"
						>
							Cancel
						</Button>
						<Button
							type="submit"
							disabled={submitting}
							className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold h-10 text-xs px-5 rounded-xl shadow-lg hover:shadow-primary/20 transition-all"
						>
							Add Mount
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
