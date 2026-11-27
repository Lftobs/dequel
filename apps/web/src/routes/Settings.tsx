import { useQuery } from "@tanstack/react-query";
import {
	Bell,
	Container,
	Database,
	Fingerprint,
	GitBranch,
	KeyRound,
	Mail,
	Server,
	Settings2,
	ShieldCheck,
	Sparkles,
} from "lucide-react";
import * as api from "../api/client";
import { ConfigWarnings } from "../components/ConfigWarnings";
import { BackupSettingsSection } from "../components/settings/BackupSettingsSection";
import { GithubIntegrationSection } from "../components/settings/GithubIntegrationSection";
import { LlmKeysSection } from "../components/settings/LlmKeysSection";
import { NotificationChannelsSection } from "../components/settings/NotificationChannelsSection";
import { RegistriesSection } from "../components/settings/RegistriesSection";
import { ServersSection } from "../components/settings/ServersSection";
import { SmtpSection } from "../components/settings/SmtpSection";
import { SsoProvidersSection } from "../components/settings/SsoProvidersSection";
import { TwoFactorSection } from "../components/settings/TwoFactorSection";
import { Badge } from "../components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";

export function Settings() {
	const { data: servers = [] } = useQuery({
		queryKey: ["servers"],
		queryFn: () => api.listServers().catch(() => []),
	});

	const { data: github } = useQuery({
		queryKey: ["github-integration"],
		queryFn: () => api.getGithubIntegration().catch(() => null),
	});

	const { data: smtp } = useQuery({
		queryKey: ["smtp-settings"],
		queryFn: () => api.getSmtpSettings().catch(() => null),
	});

	return (
		<div className="mx-auto max-w-6xl space-y-8 pb-12">
			{/* Hero Header */}
			<div className="relative overflow-hidden rounded-3xl border border-border/60 bg-gradient-to-br from-card/80 via-card/40 to-background p-6 md:p-8 backdrop-blur-md shadow-2xl">
				<div className="absolute -right-20 -top-20 h-64 w-64 rounded-full bg-orange-500/10 blur-3xl pointer-events-none" />
				<div className="absolute -left-20 -bottom-20 h-64 w-64 rounded-full bg-amber-500/5 blur-3xl pointer-events-none" />

				<div className="relative z-10 flex flex-col justify-between gap-6 md:flex-row md:items-center">
					<div className="space-y-2">
						<div className="flex items-center gap-2">
							<Badge
								variant="outline"
								className="border-orange-500/30 bg-orange-500/10 text-orange-400 text-[10px] font-mono uppercase tracking-widest px-2.5 py-0.5"
							>
								System Configuration
							</Badge>
						</div>
						<h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight text-foreground md:text-3xl">
							<Settings2 className="h-7 w-7 text-orange-500" />
							Platform Settings
						</h1>
						<p className="max-w-2xl text-xs md:text-sm text-muted-foreground leading-relaxed">
							Configure cluster infrastructure nodes, external GitHub OAuth provider integrations, and SMTP
							notifications.
						</p>
					</div>

					<div className="w-full grid grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap items-center sm:gap-3">
						<div className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card/60 px-4 py-3 shadow-inner">
							<div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500/10 text-orange-400 ring-1 ring-orange-500/20">
								<Server className="h-4 w-4" />
							</div>
							<div>
								<div className="text-xs font-semibold text-foreground">{servers.length} Registered</div>
								<div className="text-[10px] text-muted-foreground">Cluster Nodes</div>
							</div>
						</div>

						<div className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card/60 px-4 py-3 shadow-inner">
							<div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400 ring-1 ring-emerald-500/20">
								<ShieldCheck className="h-4 w-4" />
							</div>
							<div>
								<div className="text-xs font-semibold text-foreground">
									{github?.configured && smtp?.configured ? "Fully Set" : "Action Required"}
								</div>
								<div className="text-[10px] text-muted-foreground">Integrations</div>
							</div>
						</div>
					</div>
				</div>
			</div>

			<ConfigWarnings />

			{/* Main Settings Tabs */}
			<Tabs defaultValue="servers" className="space-y-6">
				<TabsList>
					<TabsTrigger value="servers" className="gap-2">
						<Server className="h-3.5 w-3.5" />
						Servers & Nodes
					</TabsTrigger>
					<TabsTrigger value="security" className="gap-2">
						<KeyRound className="h-3.5 w-3.5" />
						Two-Factor Auth
					</TabsTrigger>
					<TabsTrigger value="sso" className="gap-2">
						<Fingerprint className="h-3.5 w-3.5" />
						SSO / OAuth
					</TabsTrigger>
					<TabsTrigger value="backups" className="gap-2">
						<Database className="h-3.5 w-3.5" />
						Backups & Storage
					</TabsTrigger>
					<TabsTrigger value="github" className="gap-2">
						<GitBranch className="h-3.5 w-3.5" />
						GitHub Integration
					</TabsTrigger>
					<TabsTrigger value="smtp" className="gap-2">
						<Mail className="h-3.5 w-3.5" />
						SMTP Notifications
					</TabsTrigger>
					<TabsTrigger value="notifications" className="gap-2">
						<Bell className="h-3.5 w-3.5" />
						Event Channels
					</TabsTrigger>
					<TabsTrigger value="registries" className="gap-2">
						<Container className="h-3.5 w-3.5" />
						Registries
					</TabsTrigger>
					<TabsTrigger value="ai" className="gap-2">
						<Sparkles className="h-3.5 w-3.5" />
						AI Diagnosis
					</TabsTrigger>
				</TabsList>

				<TabsContent value="servers">
					<ServersSection />
				</TabsContent>
				<TabsContent value="security">
					<TwoFactorSection />
				</TabsContent>

				<TabsContent value="sso">
					<SsoProvidersSection />
				</TabsContent>

				<TabsContent value="backups">
					<BackupSettingsSection />
				</TabsContent>

				<TabsContent value="github">
					<GithubIntegrationSection />
				</TabsContent>

				<TabsContent value="smtp">
					<SmtpSection />
				</TabsContent>
				<TabsContent value="notifications">
					<NotificationChannelsSection />
				</TabsContent>
				<TabsContent value="registries">
					<RegistriesSection />
				</TabsContent>
				<TabsContent value="ai">
					<LlmKeysSection />
				</TabsContent>
			</Tabs>
		</div>
	);
}
