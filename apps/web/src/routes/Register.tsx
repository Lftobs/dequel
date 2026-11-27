import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight, IdCard, Lock, RefreshCw, Shield, Ticket, User, Users } from "lucide-react";
import { type FormEvent, useState } from "react";
import * as api from "../api/client";
import { DequelLogo } from "../components/DequelLogo";

export function Register() {
	const search = useSearch({ strict: false }) as { token?: string };
	const [token, setToken] = useState(search.token ?? "");
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [displayName, setDisplayName] = useState("");
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(false);

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		setError("");
		setLoading(true);
		try {
			await api.register({
				invitationToken: token.trim(),
				username: username.trim(),
				password,
				displayName,
			});
			window.location.href = "/";
		} catch (err: any) {
			setError(err.message || "Registration failed");
		} finally {
			setLoading(false);
		}
	};

	const inputClass =
		"w-full pl-9 pr-4 py-2 rounded-lg border border-[#222227] bg-[#121214] text-zinc-200 text-xs placeholder-zinc-700 focus:outline-none focus:border-orange-500 focus:ring-1 focus:ring-orange-500/20 transition-all";

	return (
		<div className="min-h-screen w-full bg-[#070708] text-zinc-100 flex items-center justify-center p-6 sm:p-10 lg:p-16 relative overflow-hidden select-none">
			<div className="absolute top-0 left-0 w-[400px] h-[400px] bg-orange-500/[0.02] blur-[100px] rounded-full pointer-events-none -translate-x-1/2 -translate-y-1/2" />

			<div className="w-full max-w-sm flex flex-col justify-between min-h-[480px] space-y-6 z-10">
				<div className="flex items-center gap-2">
					<DequelLogo className="h-6 w-6" />
					<span className="font-display font-bold text-base tracking-wider text-zinc-200">dequel</span>
					<span className="text-[9px] px-1.5 py-0.5 rounded-full bg-orange-500/10 text-orange-500 border border-orange-500/20 font-mono font-bold">
						v{__DEQUEL_VERSION__}
					</span>
				</div>

				<div className="space-y-5">
					<div className="space-y-1">
						<h1 className="text-2xl font-bold tracking-tight text-zinc-100">Join your team</h1>
						<p className="text-zinc-500 text-xs leading-normal">
							Redeem a team invitation to create your account on this Dequel instance.
						</p>
					</div>

					<div className="relative rounded-xl border border-[#1a1a1f] bg-[#0c0c0e] p-5 shadow-xl space-y-5">
						<div className="flex items-center justify-between border-b border-[#1a1a1f] pb-3">
							<span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
								<Shield className="h-3.5 w-3.5 text-zinc-400" />
								Invitation Activation
							</span>
							<span className="flex items-center gap-1 text-[9px] text-orange-400 font-medium">
								<Users className="h-3 w-3" />
								Team Access
							</span>
						</div>

						<form onSubmit={handleSubmit} className="space-y-3.5">
							<div className="space-y-1.5">
								<label className="block text-[10px] font-bold text-zinc-500 uppercase tracking-wider">
									Invitation Token
								</label>
								<div className="relative">
									<Ticket className="absolute left-3 top-2.5 h-4 w-4 text-zinc-600" />
									<input
										type="text"
										value={token}
										onChange={(e) => setToken(e.target.value)}
										className={`${inputClass} font-mono`}
										placeholder="dqi_..."
										required
									/>
								</div>
								<p className="text-[10px] text-zinc-600 leading-normal">
									Prefilled from your invitation link. You can also paste the token manually.
								</p>
							</div>

							<div className="space-y-1.5">
								<label className="block text-[10px] font-bold text-zinc-500 uppercase tracking-wider">Username</label>
								<div className="relative">
									<User className="absolute left-3 top-2.5 h-4 w-4 text-zinc-600" />
									<input
										type="text"
										value={username}
										onChange={(e) => setUsername(e.target.value)}
										className={inputClass}
										placeholder="3-32 characters, lowercase"
										required
									/>
								</div>
							</div>

							<div className="space-y-1.5">
								<label className="block text-[10px] font-bold text-zinc-500 uppercase tracking-wider">Password</label>
								<div className="relative">
									<Lock className="absolute left-3 top-2.5 h-4 w-4 text-zinc-600" />
									<input
										type="password"
										value={password}
										onChange={(e) => setPassword(e.target.value)}
										className={inputClass}
										placeholder="At least 8 characters"
										required
									/>
								</div>
							</div>

							<div className="space-y-1.5">
								<label className="block text-[10px] font-bold text-zinc-500 uppercase tracking-wider">
									Display Name <span className="text-zinc-700 font-medium">(optional)</span>
								</label>
								<div className="relative">
									<IdCard className="absolute left-3 top-2.5 h-4 w-4 text-zinc-600" />
									<input
										type="text"
										value={displayName}
										onChange={(e) => setDisplayName(e.target.value)}
										className={inputClass}
										placeholder="How your name appears to teammates"
									/>
								</div>
							</div>

							{error && (
								<p className="text-[11px] text-rose-400 bg-rose-500/5 rounded-lg px-3 py-2 border border-rose-500/10 leading-normal">
									{error}
								</p>
							)}

							<button
								type="submit"
								disabled={loading}
								className="w-full py-2 px-4 rounded-lg bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 group"
							>
								{loading ? (
									<>
										<RefreshCw className="h-3.5 w-3.5 animate-spin" />
										Creating account...
									</>
								) : (
									<>
										Create Account
										<ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-0.5 transition-transform" />
									</>
								)}
							</button>
						</form>
					</div>

					<div className="text-center">
						<Link to="/login" className="text-[11px] text-zinc-500 hover:text-orange-400 transition-colors">
							Already have an account? Sign in instead
						</Link>
					</div>
				</div>

				<div className="text-[10px] text-zinc-600 font-mono pt-4">&copy; {new Date().getFullYear()} Dequel.</div>
			</div>
		</div>
	);
}
