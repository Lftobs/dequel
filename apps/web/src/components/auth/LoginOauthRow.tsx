import { GitBranch, KeyRound } from "lucide-react";
import type { PublicOauthProvider } from "../../types/oauth";

interface LoginOauthRowProps {
	providers: PublicOauthProvider[];
}

export function LoginOauthRow({ providers }: LoginOauthRowProps) {
	if (providers.length === 0) return null;

	const start = (providerId: string) => {
		window.location.href = `/api/auth/oauth/${providerId}/start`;
	};

	return (
		<div className="space-y-2">
			<div className="flex items-center gap-2 text-[9px] font-bold uppercase tracking-wider text-zinc-600">
				<span className="h-px flex-1 bg-[#1a1a1f]" />
				SSO
				<span className="h-px flex-1 bg-[#1a1a1f]" />
			</div>
			<div className="grid gap-2">
				{providers.map((provider) => (
					<button
						key={provider.id}
						type="button"
						onClick={() => start(provider.id)}
						className="w-full py-2 px-4 rounded-lg border border-[#222227] bg-[#121214] hover:border-[#33333a] hover:bg-[#16161a] text-zinc-300 text-xs font-medium transition-all active:scale-[0.98] flex items-center justify-center gap-2"
					>
						{provider.type === "github" ? (
							<GitBranch className="h-3.5 w-3.5 text-zinc-400" />
						) : (
							<KeyRound className="h-3.5 w-3.5 text-zinc-400" />
						)}
						<span className="truncate">Continue with {provider.name}</span>
					</button>
				))}
			</div>
		</div>
	);
}
