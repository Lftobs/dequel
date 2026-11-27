import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Check, CheckCircle2, Copy, KeyRound, RefreshCw, ShieldCheck, Smartphone } from "lucide-react";
import { useState } from "react";
import * as api from "../../api/client";
import type { TotpSetupResponse } from "../../types";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { Input } from "../ui/input";

const copyToClipboard = async (text: string, onCopied: (label: string) => void, label: string) => {
	try {
		await navigator.clipboard.writeText(text);
		onCopied(label);
	} catch {
		onCopied("");
	}
};

export function TwoFactorSection() {
	const {
		data: me,
		refetch,
		isLoading,
	} = useQuery({
		queryKey: ["me", "totp"],
		queryFn: () => api.getMe(),
	});

	const [setup, setSetup] = useState<TotpSetupResponse | null>(null);
	const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
	const [code, setCode] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [copied, setCopied] = useState("");

	const totpEnabled = me?.totpEnabled ?? false;

	const handleCopied = (label: string) => {
		setCopied(label);
		window.setTimeout(() => setCopied(""), 2000);
	};

	const startSetup = async () => {
		setError("");
		setBusy(true);
		try {
			const result = await api.setupTotp();
			setSetup(result);
			setCode("");
		} catch (err) {
			setError(err instanceof Error ? err.message : "Setup failed");
		} finally {
			setBusy(false);
		}
	};

	const confirmEnable = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!code.trim()) return;
		setError("");
		setBusy(true);
		try {
			const result = await api.enableTotp(code.trim());
			setSetup(null);
			setCode("");
			setRecoveryCodes(result.recoveryCodes);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Enable failed");
		} finally {
			setBusy(false);
		}
	};

	const finishRecovery = async () => {
		setRecoveryCodes(null);
		await refetch();
	};

	const disable = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!code.trim()) return;
		setError("");
		setBusy(true);
		try {
			await api.disableTotp(code.trim());
			setCode("");
			await refetch();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Disable failed");
		} finally {
			setBusy(false);
		}
	};

	if (recoveryCodes) {
		return (
			<Card className="border-border/60 bg-card/60 backdrop-blur-sm shadow-xl overflow-hidden">
				<CardHeader className="border-b border-border/40 pb-5">
					<div className="flex items-center gap-3">
						<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400 ring-1 ring-emerald-500/20 shrink-0">
							<CheckCircle2 className="h-5 w-5" />
						</div>
						<div>
							<CardTitle className="text-lg font-semibold text-foreground">Two-Factor Auth Enabled</CardTitle>
							<p className="text-xs text-muted-foreground mt-0.5">
								Store these recovery codes now. They are shown only once and each can be used a single time.
							</p>
						</div>
					</div>
				</CardHeader>
				<CardContent className="pt-6 space-y-4">
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
						{recoveryCodes.map((value) => (
							<div
								key={value}
								className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2 font-mono text-xs text-foreground/90 break-all"
							>
								<span>{value}</span>
								<Button
									type="button"
									variant="ghost"
									size="icon"
									className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
									onClick={() => copyToClipboard(value, handleCopied, value)}
								>
									<Copy className="h-3.5 w-3.5" />
								</Button>
							</div>
						))}
					</div>
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="text-xs gap-1.5"
						onClick={() => copyToClipboard(recoveryCodes.join("\n"), handleCopied, "all")}
					>
						<Copy className="h-3.5 w-3.5" />
						{copied === "all" ? "Copied all codes" : "Copy all codes"}
					</Button>
					<Button
						type="button"
						size="sm"
						className="bg-orange-500 hover:bg-orange-600 text-white text-xs"
						onClick={finishRecovery}
					>
						I saved my recovery codes
					</Button>
				</CardContent>
			</Card>
		);
	}

	return (
		<Card className="border-border/60 bg-card/60 backdrop-blur-sm shadow-xl overflow-hidden">
			<CardHeader className="border-b border-border/40 pb-5">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
					<div className="flex items-center gap-3">
						<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/10 text-orange-400 ring-1 ring-orange-500/20 shrink-0">
							<Smartphone className="h-5 w-5" />
						</div>
						<div>
							<div className="flex items-center gap-2 flex-wrap">
								<CardTitle className="text-lg font-semibold text-foreground">Two-Factor Auth</CardTitle>
								{totpEnabled ? (
									<Badge
										variant="success"
										className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 gap-1 text-[10px]"
									>
										<ShieldCheck className="h-3 w-3" /> Enabled
									</Badge>
								) : (
									<Badge variant="warning" className="bg-amber-500/20 text-amber-300 border-amber-500/30 text-[10px]">
										Not Enabled
									</Badge>
								)}
							</div>
							<p className="text-xs text-muted-foreground mt-0.5">
								Protect your account with a time-based one-time code from any authenticator app.
							</p>
						</div>
					</div>
				</div>
			</CardHeader>

			<CardContent className="pt-6 space-y-5">
				{error && (
					<p className="text-xs font-medium flex items-center gap-1.5 text-red-400">
						<AlertCircle className="h-3.5 w-3.5 shrink-0" />
						<span>{error}</span>
					</p>
				)}

				{isLoading ? (
					<p className="text-xs text-muted-foreground">Loading account state...</p>
				) : totpEnabled ? (
					<form onSubmit={disable} className="space-y-3">
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground">Current verification code</label>
							<Input
								type="text"
								inputMode="numeric"
								autoComplete="one-time-code"
								maxLength={7}
								value={code}
								onChange={(e) => setCode(e.target.value)}
								placeholder="000000"
								className="bg-card border-border/80 text-xs font-mono tracking-[0.3em] focus:ring-orange-500/50 max-w-xs"
								required
							/>
							<p className="text-[11px] text-muted-foreground">
								Enter a currently valid code to turn two-factor auth off. This also invalidates your recovery codes.
							</p>
						</div>
						<Button
							type="submit"
							size="sm"
							disabled={busy || !code.trim()}
							className="bg-red-500 hover:bg-red-600 text-white font-medium text-xs px-5 shadow-md w-full sm:w-auto gap-1.5"
						>
							{busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
							Disable Two-Factor Auth
						</Button>
					</form>
				) : setup ? (
					<div className="space-y-5">
						<div className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-3">
							<div className="space-y-1.5">
								<div className="flex items-center justify-between gap-2">
									<label className="text-xs font-semibold text-foreground">Secret</label>
									<Button
										type="button"
										variant="ghost"
										size="sm"
										className="h-7 text-xs text-orange-400 hover:text-orange-300 hover:bg-orange-500/10 gap-1.5"
										onClick={() => copyToClipboard(setup.secret, handleCopied, "secret")}
									>
										{copied === "secret" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
										{copied === "secret" ? "Copied" : "Copy"}
									</Button>
								</div>
								<p className="rounded-lg border border-border/70 bg-card/80 px-3 py-2 font-mono text-xs text-foreground/90 break-all select-all">
									{setup.secret}
								</p>
							</div>
							<div className="space-y-1.5">
								<div className="flex items-center justify-between gap-2">
									<label className="text-xs font-semibold text-foreground">Authenticator URI</label>
									<Button
										type="button"
										variant="ghost"
										size="sm"
										className="h-7 text-xs text-orange-400 hover:text-orange-300 hover:bg-orange-500/10 gap-1.5"
										onClick={() => copyToClipboard(setup.otpauthUri, handleCopied, "uri")}
									>
										{copied === "uri" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
										{copied === "uri" ? "Copied" : "Copy"}
									</Button>
								</div>
								<p className="rounded-lg border border-border/70 bg-card/80 px-3 py-2 font-mono text-[11px] text-muted-foreground break-all">
									{setup.otpauthUri}
								</p>
							</div>
							<p className="text-[11px] text-muted-foreground">
								Add the secret to your authenticator app, then confirm with the current six digit code below.
							</p>
						</div>
						<form onSubmit={confirmEnable} className="space-y-3">
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground">Verification code</label>
								<Input
									type="text"
									inputMode="numeric"
									autoComplete="one-time-code"
									maxLength={7}
									value={code}
									onChange={(e) => setCode(e.target.value)}
									placeholder="000000"
									className="bg-card border-border/80 text-xs font-mono tracking-[0.3em] focus:ring-orange-500/50 max-w-xs"
									required
								/>
							</div>
							<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
								<Button
									type="submit"
									size="sm"
									disabled={busy || !code.trim()}
									className="bg-orange-500 hover:bg-orange-600 text-white font-medium text-xs px-5 shadow-md w-full sm:w-auto gap-1.5"
								>
									{busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
									Enable Two-Factor Auth
								</Button>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									className="text-xs text-muted-foreground"
									onClick={() => {
										setSetup(null);
										setCode("");
										setError("");
									}}
								>
									Cancel
								</Button>
							</div>
						</form>
					</div>
				) : (
					<div className="space-y-3">
						<p className="text-xs text-muted-foreground leading-relaxed">
							With two-factor auth enabled, signing in asks for a six digit code after your password. Ten single-use
							recovery codes are generated when you enable it.
						</p>
						<Button
							type="button"
							size="sm"
							className="bg-orange-500 hover:bg-orange-600 text-white font-medium text-xs px-5 shadow-md w-full sm:w-auto gap-1.5"
							onClick={startSetup}
							disabled={busy}
						>
							{busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
							Start Setup
						</Button>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
