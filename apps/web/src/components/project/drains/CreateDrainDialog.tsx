import type React from "react";
import { useState } from "react";
import * as api from "../../../api/client";
import type { Environment } from "../../../types";
import { Button } from "../../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../ui/dialog";
import { Input } from "../../ui/input";

interface CreateDrainDialogProps {
	projectId: string;
	environments: Environment[];
	defaultEnvironmentId: string | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onCreated: () => void;
}

interface HeaderDraft {
	key: string;
	value: string;
}

const generateSecret = () => {
	const bytes = new Uint8Array(24);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

const isHttpsUrl = (value: string) => {
	try {
		return new URL(value).protocol === "https:";
	} catch {
		return false;
	}
};

export function CreateDrainDialog({
	projectId,
	environments,
	defaultEnvironmentId,
	open,
	onOpenChange,
	onCreated,
}: CreateDrainDialogProps) {
	const [name, setName] = useState("");
	const [url, setUrl] = useState("");
	const [secret, setSecret] = useState("");
	const [secretVisible, setSecretVisible] = useState(false);
	const [environmentId, setEnvironmentId] = useState<string>(defaultEnvironmentId ?? "");
	const [batchSeconds, setBatchSeconds] = useState("10");
	const [headers, setHeaders] = useState<HeaderDraft[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const [submitting, setSubmitting] = useState(false);

	const reset = () => {
		setName("");
		setUrl("");
		setSecret("");
		setSecretVisible(false);
		setEnvironmentId(defaultEnvironmentId ?? "");
		setBatchSeconds("10");
		setHeaders([]);
		setError(null);
		setCopied(false);
	};

	const copySecret = async () => {
		if (!secret) return;
		try {
			await navigator.clipboard.writeText(secret);
			setCopied(true);
			setTimeout(() => setCopied(false), 3000);
		} catch {
			setError("Could not copy the secret to the clipboard");
		}
	};

	const updateHeader = (index: number, patch: Partial<HeaderDraft>) => {
		setHeaders((prev) => prev.map((header, i) => (i === index ? { ...header, ...patch } : header)));
	};

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim()) return;
		if (!isHttpsUrl(url.trim())) {
			setError("url must be a valid https endpoint");
			return;
		}
		setSubmitting(true);
		setError(null);
		try {
			const extraHeaders = Object.fromEntries(
				headers.filter((header) => header.key.trim()).map((header) => [header.key.trim(), header.value]),
			);
			await api.createLogDrain(projectId, {
				name: name.trim(),
				url: url.trim(),
				secret: secret.trim() || null,
				extraHeaders,
				environmentId: environmentId || null,
				batchSeconds: Number(batchSeconds) || 10,
			});
			reset();
			onOpenChange(false);
			onCreated();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to create drain");
		} finally {
			setSubmitting(false);
		}
	};

	const inputClass =
		"flex h-10 w-full rounded-lg border border-input bg-[#0d0d11] px-3 py-2 text-sm shadow-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent";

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
					<DialogTitle className="text-lg font-bold text-foreground">Create Log Drain</DialogTitle>
					<DialogDescription className="text-xs text-muted-foreground">
						Ship the running deployment's container logs to an https endpoint in signed batches.
					</DialogDescription>
				</DialogHeader>
				<form onSubmit={submit} className="space-y-4 pt-2">
					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Name</label>
						<Input
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder="Axiom production"
							required
							className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm rounded-lg"
						/>
					</div>

					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
							Endpoint (https)
						</label>
						<Input
							value={url}
							onChange={(e) => setUrl(e.target.value)}
							placeholder="https://api.axiom.co/v1/datasets/xyz/ingest"
							required
							className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm font-mono rounded-lg"
						/>
						{url.trim() !== "" && !isHttpsUrl(url.trim()) && (
							<p className="text-[11px] text-destructive">url must be a valid https endpoint</p>
						)}
					</div>

					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
							Signing secret
						</label>
						<div className="flex flex-col sm:flex-row gap-2">
							<Input
								type={secretVisible ? "text" : "password"}
								value={secret}
								onChange={(e) => setSecret(e.target.value)}
								placeholder="Optional HMAC-SHA256 signing secret"
								className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm font-mono rounded-lg flex-1"
							/>
							<div className="flex gap-2">
								<Button
									type="button"
									variant="ghost"
									onClick={() => setSecretVisible((prev) => !prev)}
									className="h-10 px-3 rounded-lg text-xs hover:bg-[#1a1a21] border border-border"
									aria-label={secretVisible ? "Hide secret" : "Reveal secret"}
								>
									{secretVisible ? "Hide" : "Reveal"}
								</Button>
								<Button
									type="button"
									variant="ghost"
									disabled={!secret}
									onClick={copySecret}
									className="h-10 px-3 rounded-lg text-xs hover:bg-[#1a1a21] border border-border"
								>
									{copied ? "Copied" : "Copy"}
								</Button>
								<Button
									type="button"
									variant="ghost"
									onClick={() => {
										setSecret(generateSecret());
										setSecretVisible(true);
									}}
									className="h-10 px-3 rounded-lg text-xs hover:bg-[#1a1a21] border border-border"
								>
									Generate
								</Button>
							</div>
						</div>
						<p className="text-[11px] text-muted-foreground leading-relaxed">
							Sent as the x-dequel-signature header (HMAC-SHA256 of each batch body). Stored encrypted, never shown
							again after saving.
						</p>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
						<div className="grid gap-2">
							<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
								Environment
							</label>
							<select value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)} className={inputClass}>
								<option value="">All environments (latest running)</option>
								{environments.map((env) => (
									<option key={env.id} value={env.id}>
										{env.name}
									</option>
								))}
							</select>
						</div>
						<div className="grid gap-2">
							<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
								Batch window (seconds)
							</label>
							<Input
								type="number"
								min={5}
								max={300}
								value={batchSeconds}
								onChange={(e) => setBatchSeconds(e.target.value)}
								className="h-10 bg-[#0d0d11] border-input focus:ring-2 focus:ring-primary text-sm rounded-lg"
							/>
						</div>
					</div>

					<div className="grid gap-2">
						<label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
							Extra headers
						</label>
						<div className="space-y-2">
							{headers.map((header, index) => (
								<div key={index} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
									<Input
										value={header.key}
										onChange={(e) => updateHeader(index, { key: e.target.value })}
										placeholder="Header"
										className="h-9 bg-[#0d0d11] border-input text-xs font-mono rounded-lg"
									/>
									<Input
										value={header.value}
										onChange={(e) => updateHeader(index, { value: e.target.value })}
										placeholder="Value"
										className="h-9 bg-[#0d0d11] border-input text-xs font-mono rounded-lg"
									/>
									<Button
										type="button"
										variant="ghost"
										onClick={() => setHeaders((prev) => prev.filter((_, i) => i !== index))}
										className="h-9 px-3 rounded-lg text-xs text-destructive hover:bg-destructive/10 border border-border"
									>
										Remove
									</Button>
								</div>
							))}
						</div>
						<Button
							type="button"
							variant="ghost"
							onClick={() => setHeaders((prev) => [...prev, { key: "", value: "" }])}
							className="h-9 px-3 rounded-lg text-xs hover:bg-[#1a1a21] border border-border w-full sm:w-auto"
						>
							Add header
						</Button>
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
							Create Drain
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
