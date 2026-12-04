import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileUp, Globe, Loader2, ShieldAlert, TerminalSquare } from "lucide-react";
import { useRef, useState } from "react";
import * as api from "../../api/client";
import type { Database, DatabaseImport } from "../../types";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import { Input } from "../ui/input";

interface DatabaseImportPanelProps {
	database: Database;
}

const statusTone = (status: DatabaseImport["status"]) => {
	if (status === "completed") return "border-emerald-500/30 bg-emerald-500/10 text-emerald-400";
	if (status === "failed") return "border-red-500/30 bg-red-500/10 text-red-400";
	return "border-amber-500/30 bg-amber-500/10 text-amber-400";
};

const formatBytes = (bytes: number | null): string => {
	if (!bytes) return "-";
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const timeAgo = (iso: string): string => {
	const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes}m ago`;
	if (minutes < 24) return `${Math.floor(minutes / 60)}h ago`;
	return `${Math.floor(minutes / 1440)}d ago`;
};

export function DatabaseImportPanel({ database }: DatabaseImportPanelProps) {
	const queryClient = useQueryClient();
	const fileInputRef = useRef<HTMLInputElement>(null);
	const [tab, setTab] = useState<"upload" | "url" | "text">("upload");
	const [url, setUrl] = useState("");
	const [dumpText, setDumpText] = useState("");
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
	const [dragging, setDragging] = useState(false);

	const { data: imports = [] } = useQuery({
		queryKey: ["database-imports", database.id],
		queryFn: () => api.listDatabaseImports(database.id).catch(() => []),
		refetchInterval: 3000,
	});

	const invalidate = () => queryClient.invalidateQueries({ queryKey: ["database-imports", database.id] });

	const runImport = async (fn: () => Promise<unknown>) => {
		setBusy(true);
		setNotice(null);
		try {
			await fn();
			setNotice({ ok: true, text: "Import started. Data is restored when the entry shows Completed." });
			invalidate();
		} catch (err: any) {
			setNotice({ ok: false, text: err.message || "Failed to start import" });
		} finally {
			setBusy(false);
		}
	};

	const handleFile = (file: File | undefined) => {
		if (!file) return;
		if (database.status !== "running") {
			setNotice({ ok: false, text: "Database must be running to import a dump" });
			return;
		}
		void runImport(() => api.importDatabaseDumpFile(database.id, file));
	};

	const handleUrl = () => {
		if (!url.trim()) return;
		void runImport(() => api.importDatabaseDump(database.id, { url: url.trim() }));
	};

	const handleText = () => {
		if (!dumpText.trim()) return;
		void runImport(() => api.importDatabaseDump(database.id, { text: dumpText }));
	};

	const tabs = [
		{ id: "upload" as const, label: "Upload file", icon: FileUp },
		{ id: "url" as const, label: "Fetch from URL", icon: Globe },
		{ id: "text" as const, label: "Paste dump", icon: TerminalSquare },
	];

	const running = imports.some((i) => i.status === "pending" || i.status === "running");

	return (
		<div className="space-y-6">
			<Card className="border-border/60 bg-card/60 backdrop-blur-md shadow-xl rounded-3xl overflow-hidden">
				<CardHeader className="border-b border-border/40 pb-4">
					<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
						<div className="flex items-center gap-3">
							<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/10 text-orange-400 ring-1 ring-orange-500/20">
								<FileUp className="h-5 w-5" />
							</div>
							<div>
								<CardTitle className="text-base font-bold text-foreground">Import data into {database.name}</CardTitle>
								<CardDescription className="text-xs text-muted-foreground">
									Upload a dump, fetch one from a URL, or paste SQL. The database is emptied first, then the dump is
									applied.
								</CardDescription>
							</div>
						</div>
					</div>
				</CardHeader>

				<CardContent className="p-6 space-y-4">
					{notice && (
						<div
							className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
								notice.ok
									? "border-emerald-500/20 bg-emerald-500/10 text-emerald-400"
									: "border-red-500/20 bg-red-500/10 text-red-400"
							}`}
						>
							{notice.ok ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
							{notice.text}
						</div>
					)}

					<div className="flex flex-wrap gap-2" role="tablist" aria-label="Import source">
						{tabs.map((t) => (
							<button
								key={t.id}
								type="button"
								role="tab"
								aria-selected={tab === t.id}
								onClick={() => setTab(t.id)}
								className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
									tab === t.id
										? "border-orange-500/40 bg-orange-500/10 text-orange-400"
										: "border-border/60 text-muted-foreground hover:text-foreground"
								}`}
							>
								<t.icon className="h-3.5 w-3.5" />
								{t.label}
							</button>
						))}
					</div>

					{tab === "upload" && (
						<button
							type="button"
							onClick={() => fileInputRef.current?.click()}
							onDragOver={(e) => {
								e.preventDefault();
								setDragging(true);
							}}
							onDragLeave={() => setDragging(false)}
							onDrop={(e) => {
								e.preventDefault();
								setDragging(false);
								handleFile(e.dataTransfer.files?.[0]);
							}}
							disabled={busy || database.status !== "running"}
							className={`flex w-full flex-col items-center justify-center rounded-2xl border border-dashed p-6 text-center transition-colors disabled:opacity-60 ${
								dragging ? "border-orange-500/60 bg-orange-500/5" : "border-border/80 bg-black/20"
							}`}
						>
							<FileUp className="h-6 w-6 text-muted-foreground mb-2" />
							<p className="text-xs text-muted-foreground mb-3">
								Drop a dump file here or choose one. Supported: pg, mysql/mariadb, mongorestore archives, RDB, SQL.
							</p>
							<input
								ref={fileInputRef}
								type="file"
								className="hidden"
								onChange={(e) => handleFile(e.target.files?.[0])}
								aria-label="Dump file"
							/>
							<span className="border border-orange-500/40 text-orange-400 hover:bg-orange-500/10 text-xs h-9 px-4 rounded-xl inline-flex items-center">
								{busy ? "Uploading..." : "Choose file"}
							</span>
						</button>
					)}

					{tab === "url" && (
						<div className="space-y-2">
							<label htmlFor="import-url" className="text-xs font-medium text-foreground">
								Dump URL (http/https, public hosts only)
							</label>
							<div className="flex flex-col sm:flex-row gap-2">
								<Input
									id="import-url"
									value={url}
									onChange={(e) => setUrl(e.target.value)}
									placeholder="https://example.com/backups/app.sql.gz"
									className="bg-background/50 border-border/80 font-mono text-xs rounded-xl h-10"
									disabled={busy || database.status !== "running"}
								/>
								<Button
									onClick={handleUrl}
									disabled={busy || !url.trim() || database.status !== "running"}
									className="bg-orange-500 hover:bg-orange-600 text-white font-medium text-xs h-10 px-5 rounded-xl"
								>
									{busy ? "Starting..." : "Fetch and import"}
								</Button>
							</div>
						</div>
					)}

					{tab === "text" && (
						<div className="space-y-2">
							<label htmlFor="import-text" className="text-xs font-medium text-foreground">
								Paste dump contents
							</label>
							<textarea
								id="import-text"
								value={dumpText}
								onChange={(e) => setDumpText(e.target.value)}
								rows={8}
								placeholder={
									database.type === "mongodb"
										? "mongorestore --archive payload (BSON)"
										: "SQL statements, e.g. CREATE TABLE ...; INSERT INTO ...;"
								}
								className="w-full rounded-2xl border border-border/80 bg-background/50 p-3 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/30"
								disabled={busy || database.status !== "running"}
							/>
							<Button
								onClick={handleText}
								disabled={busy || !dumpText.trim() || database.status !== "running"}
								className="bg-orange-500 hover:bg-orange-600 text-white font-medium text-xs h-10 px-5 rounded-xl"
							>
								{busy ? "Starting..." : "Import dump"}
							</Button>
						</div>
					)}

					<div className="pt-2">
						<div className="flex items-center justify-between text-xs font-semibold text-muted-foreground uppercase tracking-wider pb-2">
							<span>Import history</span>
							{running && <span className="text-amber-400 normal-case font-mono">import in progress...</span>}
						</div>
						{imports.length === 0 ? (
							<div className="flex min-h-24 flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 bg-black/20 p-6 text-center">
								<p className="text-xs text-muted-foreground">No imports yet for this database.</p>
							</div>
						) : (
							<div className="divide-y divide-border/40 border border-border/60 rounded-2xl bg-black/20 overflow-hidden">
								{imports.map((imp) => (
									<ImportRow key={imp.id} imp={imp} />
								))}
							</div>
						)}
					</div>
				</CardContent>
			</Card>
		</div>
	);
}

const ImportRow = ({ imp }: { imp: DatabaseImport }) => (
	<div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 gap-2">
		<div className="space-y-1 min-w-0">
			<div className="flex items-center gap-2 flex-wrap">
				<span className="text-xs font-mono font-semibold text-foreground truncate">
					{imp.filename || `${imp.sourceType} dump`}
				</span>
				<Badge variant="outline" className={`text-[10px] uppercase font-mono px-2 py-0.5 ${statusTone(imp.status)}`}>
					{imp.status}
				</Badge>
			</div>
			<div className="flex items-center gap-4 text-[11px] text-muted-foreground font-mono">
				<span className="capitalize">{imp.sourceType}</span>
				<span>{formatBytes(imp.sizeBytes)}</span>
				<span>{timeAgo(imp.createdAt)}</span>
			</div>
			{imp.error && <p className="text-[11px] text-red-400 break-words">{imp.error}</p>}
		</div>
	</div>
);
