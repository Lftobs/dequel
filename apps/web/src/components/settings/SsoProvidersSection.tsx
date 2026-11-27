import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle, Fingerprint, GitBranch, KeyRound, Pencil, Plus, Power, Trash2, X } from "lucide-react";
import type React from "react";
import { useState } from "react";
import * as api from "../../api/client";
import type { OauthProvider, OauthProviderType } from "../../types/oauth";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

interface FormState {
	type: OauthProviderType;
	name: string;
	clientId: string;
	clientSecret: string;
	enabled: boolean;
	authorizationEndpoint: string;
	tokenEndpoint: string;
	userinfoEndpoint: string;
	scopes: string;
}

const emptyForm: FormState = {
	type: "github",
	name: "",
	clientId: "",
	clientSecret: "",
	enabled: true,
	authorizationEndpoint: "",
	tokenEndpoint: "",
	userinfoEndpoint: "",
	scopes: "",
};

const providerIcon = (type: OauthProviderType) =>
	type === "github" ? <GitBranch className="h-3.5 w-3.5" /> : <KeyRound className="h-3.5 w-3.5" />;

export function SsoProvidersSection() {
	const queryClient = useQueryClient();
	const { data: providers = [], refetch } = useQuery({
		queryKey: ["oauth-providers"],
		queryFn: () => api.listOauthProviders().catch(() => []),
	});

	const [isCreating, setIsCreating] = useState(false);
	const [editing, setEditing] = useState<OauthProvider | null>(null);
	const [form, setForm] = useState<FormState>(emptyForm);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const [deletingId, setDeletingId] = useState<string | null>(null);

	const patch = (value: Partial<FormState>) => setForm((current) => ({ ...current, ...value }));

	const openCreate = () => {
		setEditing(null);
		setForm(emptyForm);
		setError("");
		setIsCreating(true);
	};

	const openEdit = (provider: OauthProvider) => {
		setEditing(provider);
		setForm({
			type: provider.type,
			name: provider.name,
			clientId: provider.clientId,
			clientSecret: "",
			enabled: provider.enabled,
			authorizationEndpoint: provider.oidcConfig?.authorizationEndpoint ?? "",
			tokenEndpoint: provider.oidcConfig?.tokenEndpoint ?? "",
			userinfoEndpoint: provider.oidcConfig?.userinfoEndpoint ?? "",
			scopes: provider.oidcConfig?.scopes ?? "",
		});
		setError("");
		setIsCreating(true);
	};

	const closeForm = () => {
		setIsCreating(false);
		setEditing(null);
		setForm(emptyForm);
		setError("");
	};

	const oidcConfig =
		form.type === "oidc"
			? {
					authorizationEndpoint: form.authorizationEndpoint.trim(),
					tokenEndpoint: form.tokenEndpoint.trim(),
					userinfoEndpoint: form.userinfoEndpoint.trim(),
					...(form.scopes.trim() ? { scopes: form.scopes.trim() } : {}),
				}
			: undefined;

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setSaving(true);
		setError("");
		try {
			if (editing) {
				await api.updateOauthProvider(editing.id, {
					name: form.name.trim(),
					clientId: form.clientId.trim(),
					enabled: form.enabled,
					...(form.clientSecret ? { clientSecret: form.clientSecret } : {}),
					...(oidcConfig ? { oidcConfig } : {}),
				});
			} else {
				await api.createOauthProvider({
					type: form.type,
					name: form.name.trim(),
					clientId: form.clientId.trim(),
					clientSecret: form.clientSecret,
					enabled: form.enabled,
					...(oidcConfig ? { oidcConfig } : {}),
				});
			}
			closeForm();
			refetch();
			queryClient.invalidateQueries({ queryKey: ["oauth-providers"] });
		} catch (err: any) {
			setError(err.message || "Failed to save provider");
		} finally {
			setSaving(false);
		}
	};

	const handleDelete = async (id: string) => {
		setDeletingId(id);
		try {
			await api.deleteOauthProvider(id);
			refetch();
		} finally {
			setDeletingId(null);
		}
	};

	const toggleEnabled = async (provider: OauthProvider) => {
		await api.updateOauthProvider(provider.id, { enabled: !provider.enabled }).catch(() => null);
		refetch();
	};

	return (
		<Card className="border-border/60 bg-card/60 backdrop-blur-sm shadow-xl overflow-hidden">
			<CardHeader className="border-b border-border/40 pb-5">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
					<div className="flex items-center gap-3">
						<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/10 text-orange-500 ring-1 ring-orange-500/20">
							<Fingerprint className="h-5 w-5" />
						</div>
						<div>
							<CardTitle className="text-lg font-semibold text-foreground">SSO / OAuth Login</CardTitle>
							<p className="text-xs text-muted-foreground mt-0.5">
								GitHub OAuth and OIDC providers that sign users into the dashboard.
							</p>
						</div>
					</div>
					<Button
						onClick={isCreating ? closeForm : openCreate}
						size="sm"
						className="bg-orange-500 hover:bg-orange-600 text-white font-medium shadow-md transition-all gap-1.5 self-start sm:self-auto"
					>
						{isCreating ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
						{isCreating ? "Close" : "Add Provider"}
					</Button>
				</div>
			</CardHeader>

			<CardContent className="pt-6 space-y-6">
				{isCreating && (
					<form onSubmit={handleSubmit} className="rounded-2xl border border-border/80 bg-background/40 p-5 space-y-4">
						{error && (
							<div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs">
								{error}
							</div>
						)}
						<div className="grid gap-4 sm:grid-cols-2">
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground">Provider Type</label>
								<Select
									value={form.type}
									onValueChange={(value: OauthProviderType) => patch({ type: value })}
									disabled={Boolean(editing)}
								>
									<SelectTrigger className="bg-card border-border/80 text-xs h-9">
										<SelectValue />
									</SelectTrigger>
									<SelectContent className="bg-card border-border text-xs">
										<SelectItem value="github">GitHub OAuth</SelectItem>
										<SelectItem value="oidc">OIDC / SSO</SelectItem>
									</SelectContent>
								</Select>
							</div>
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground">Display Name</label>
								<Input
									placeholder={form.type === "github" ? "e.g. GitHub" : "e.g. Okta"}
									value={form.name}
									onChange={(e) => patch({ name: e.target.value })}
									className="bg-card border-border/80 text-xs"
									required
								/>
							</div>
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground">Client ID</label>
								<Input
									placeholder="OAuth app client id"
									value={form.clientId}
									onChange={(e) => patch({ clientId: e.target.value })}
									className="bg-card border-border/80 text-xs font-mono"
									required
								/>
							</div>
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground">
									Client Secret {editing && <span className="text-muted-foreground">(leave blank to keep)</span>}
								</label>
								<Input
									type="password"
									placeholder={editing?.hasClientSecret ? "Stored secret" : "OAuth app client secret"}
									value={form.clientSecret}
									onChange={(e) => patch({ clientSecret: e.target.value })}
									className="bg-card border-border/80 text-xs"
									required={!editing}
								/>
							</div>
						</div>

						{form.type === "oidc" && (
							<div className="grid gap-4 sm:grid-cols-2 border-t border-border/40 pt-4">
								<div className="space-y-1.5">
									<label className="text-xs font-medium text-foreground">Authorization Endpoint</label>
									<Input
										placeholder="https://idp.example.com/authorize"
										value={form.authorizationEndpoint}
										onChange={(e) => patch({ authorizationEndpoint: e.target.value })}
										className="bg-card border-border/80 text-xs font-mono"
										required
									/>
								</div>
								<div className="space-y-1.5">
									<label className="text-xs font-medium text-foreground">Token Endpoint</label>
									<Input
										placeholder="https://idp.example.com/token"
										value={form.tokenEndpoint}
										onChange={(e) => patch({ tokenEndpoint: e.target.value })}
										className="bg-card border-border/80 text-xs font-mono"
										required
									/>
								</div>
								<div className="space-y-1.5">
									<label className="text-xs font-medium text-foreground">Userinfo Endpoint</label>
									<Input
										placeholder="https://idp.example.com/userinfo"
										value={form.userinfoEndpoint}
										onChange={(e) => patch({ userinfoEndpoint: e.target.value })}
										className="bg-card border-border/80 text-xs font-mono"
										required
									/>
								</div>
								<div className="space-y-1.5">
									<label className="text-xs font-medium text-foreground">Scopes</label>
									<Input
										placeholder="openid profile email"
										value={form.scopes}
										onChange={(e) => patch({ scopes: e.target.value })}
										className="bg-card border-border/80 text-xs font-mono"
									/>
								</div>
							</div>
						)}

						<label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
							<input
								type="checkbox"
								checked={form.enabled}
								onChange={(e) => patch({ enabled: e.target.checked })}
								className="h-4 w-4 accent-orange-500"
							/>
							Enabled for login
						</label>

						<p className="text-[10px] text-muted-foreground">
							Secrets are encrypted at rest. The callback URL for each provider is /api/auth/oauth/&lt;provider
							id&gt;/callback.
						</p>
						<div className="flex justify-end gap-2 pt-2 border-t border-border/40">
							<Button type="button" variant="ghost" size="sm" onClick={closeForm} className="text-xs">
								Cancel
							</Button>
							<Button
								type="submit"
								size="sm"
								disabled={saving}
								className="bg-orange-500 hover:bg-orange-600 text-white text-xs font-medium px-4"
							>
								{saving ? "Saving..." : editing ? "Save Provider" : "Add Provider"}
							</Button>
						</div>
					</form>
				)}

				{providers.length === 0 ? (
					<div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 py-12 text-center">
						<div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary/60 text-muted-foreground mb-3">
							<Fingerprint className="h-6 w-6" />
						</div>
						<h3 className="text-sm font-semibold text-foreground">No SSO Providers Configured</h3>
						<p className="text-xs text-muted-foreground max-w-sm mt-1 mb-4">
							Add a GitHub OAuth app or an OIDC provider so users can sign in without a local password.
						</p>
						<Button
							size="sm"
							onClick={openCreate}
							variant="outline"
							className="text-xs border-orange-500/40 text-orange-400 hover:bg-orange-500/10"
						>
							Add First Provider
						</Button>
					</div>
				) : (
					<div className="space-y-2.5">
						{providers.map((provider) => (
							<div
								key={provider.id}
								className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/30 p-4"
							>
								<div className="min-w-0 space-y-1">
									<div className="flex items-center gap-2 flex-wrap">
										<span className="flex items-center gap-1.5 text-sm font-semibold text-foreground break-all">
											{providerIcon(provider.type)}
											{provider.name}
										</span>
										<Badge variant="outline" className="text-[10px] font-mono uppercase">
											{provider.type}
										</Badge>
										{provider.enabled ? (
											<Badge className="text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
												Enabled
											</Badge>
										) : (
											<Badge variant="outline" className="text-[10px] text-muted-foreground">
												Disabled
											</Badge>
										)}
									</div>
									<p className="text-xs text-muted-foreground font-mono break-all">
										{provider.clientId} · {provider.hasClientSecret ? "secret stored" : "no secret"}
									</p>
								</div>
								<div className="flex items-center gap-1 self-end sm:self-auto shrink-0">
									<Button
										variant="ghost"
										size="icon"
										title={provider.enabled ? "Disable provider" : "Enable provider"}
										className="h-8 w-8 text-muted-foreground hover:text-primary"
										onClick={() => toggleEnabled(provider)}
									>
										<Power className="h-4 w-4" />
									</Button>
									<Button
										variant="ghost"
										size="icon"
										title="Edit provider"
										className="h-8 w-8 text-muted-foreground hover:text-primary"
										onClick={() => openEdit(provider)}
									>
										<Pencil className="h-4 w-4" />
									</Button>
									<Button
										variant="ghost"
										size="icon"
										title="Delete provider"
										className="h-8 w-8 text-muted-foreground hover:text-destructive"
										disabled={deletingId === provider.id}
										onClick={() => handleDelete(provider.id)}
									>
										<Trash2 className="h-4 w-4" />
									</Button>
								</div>
							</div>
						))}
						<div className="flex items-center gap-1.5 text-[10px] text-muted-foreground px-1">
							<CheckCircle className="h-3 w-3 text-emerald-400" />
							Enabled providers appear as sign-in buttons on the login page.
						</div>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
