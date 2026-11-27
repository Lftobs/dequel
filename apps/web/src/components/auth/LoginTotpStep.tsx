import { KeyRound, RefreshCw, Shield } from "lucide-react";
import { type FormEvent, useState } from "react";
import * as api from "../../api/client";

interface LoginTotpStepProps {
	totpChallengeToken: string;
	onBack: () => void;
}

export function LoginTotpStep({ totpChallengeToken, onBack }: LoginTotpStepProps) {
	const [code, setCode] = useState("");
	const [recoveryCode, setRecoveryCode] = useState("");
	const [useRecovery, setUseRecovery] = useState(false);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(false);

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		setError("");
		setLoading(true);
		try {
			const res = await api.verifyTotp(
				useRecovery
					? { totpChallengeToken, recoveryCode: recoveryCode.trim() }
					: { totpChallengeToken, code: code.replace(/\s+/g, "") },
			);
			if (res.username) {
				window.location.href = "/";
			}
		} catch (err: any) {
			setError(err.message || "Verification failed");
		} finally {
			setLoading(false);
		}
	};

	return (
		<form onSubmit={handleSubmit} className="space-y-3.5">
			<div className="space-y-1.5">
				<label className="block text-[10px] font-bold text-zinc-500 uppercase tracking-wider">
					{useRecovery ? "Recovery Code" : "Two-Factor Code"}
				</label>
				{useRecovery ? (
					<div className="relative">
						<KeyRound className="absolute left-3 top-2.5 h-4 w-4 text-zinc-600" />
						<input
							type="text"
							value={recoveryCode}
							onChange={(e) => setRecoveryCode(e.target.value)}
							className="w-full pl-9 pr-4 py-2 rounded-lg border border-[#222227] bg-[#121214] text-zinc-200 text-xs placeholder-zinc-700 focus:outline-none focus:border-orange-500 focus:ring-1 focus:ring-orange-500/20 transition-all font-mono"
							placeholder="dqr-0000000000000000"
							required
						/>
					</div>
				) : (
					<div className="relative">
						<Shield className="absolute left-3 top-2.5 h-4 w-4 text-zinc-600" />
						<input
							type="text"
							inputMode="numeric"
							autoComplete="one-time-code"
							maxLength={7}
							value={code}
							onChange={(e) => setCode(e.target.value)}
							className="w-full pl-9 pr-4 py-2 rounded-lg border border-[#222227] bg-[#121214] text-zinc-200 text-xs placeholder-zinc-700 focus:outline-none focus:border-orange-500 focus:ring-1 focus:ring-orange-500/20 transition-all font-mono tracking-[0.3em]"
							placeholder="000000"
							required
						/>
					</div>
				)}
			</div>

			{error && (
				<p className="text-[11px] text-rose-400 bg-rose-500/5 rounded-lg px-3 py-2 border border-rose-500/10 leading-normal">
					{error}
				</p>
			)}

			<button
				type="submit"
				disabled={loading}
				className="w-full py-2 px-4 rounded-lg bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
			>
				{loading ? (
					<>
						<RefreshCw className="h-3.5 w-3.5 animate-spin" />
						Verifying...
					</>
				) : (
					"Verify and Sign In"
				)}
			</button>

			<div className="flex items-center justify-between pt-1">
				<button
					type="button"
					onClick={onBack}
					className="text-[11px] text-zinc-500 hover:text-orange-400 transition-colors"
				>
					Back to sign in
				</button>
				<button
					type="button"
					onClick={() => {
						setUseRecovery((prev) => !prev);
						setError("");
					}}
					className="text-[11px] text-zinc-500 hover:text-orange-400 transition-colors"
				>
					{useRecovery ? "Use a two-factor code" : "Use a recovery code"}
				</button>
			</div>
		</form>
	);
}
