import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt } from "drizzle-orm";
import { getDb } from "../db/db-provider";
import { now } from "../db/repo/helpers";
import { refreshTokens } from "../db/schema";

let jwtSecret = "";

export const initAuth = (secret: string) => {
	jwtSecret = secret;
};

const b64url = (buf: ArrayBuffer): string =>
	btoa(String.fromCharCode(...new Uint8Array(buf)))
		.replace(/=/g, "")
		.replace(/\+/g, "-")
		.replace(/\//g, "_");

const b64urlDecode = (str: string): ArrayBuffer => {
	str = str.replace(/-/g, "+").replace(/_/g, "/");
	while (str.length % 4) str += "=";
	return Uint8Array.from(atob(str), (c) => c.charCodeAt(0)).buffer;
};

const encoder = new TextEncoder();

const hmacSign = async (data: string): Promise<string> => {
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(jwtSecret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
	return b64url(sig);
};

export interface JwtPayload {
	sub: string;
	uid?: string;
	iat: number;
	exp: number;
}

export const signAccessToken = async (username: string, uid?: string): Promise<string> => {
	const header = b64url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
	const current = Math.floor(Date.now() / 1000);
	const payload = b64url(
		encoder.encode(
			JSON.stringify({
				sub: username,
				...(uid ? { uid } : {}),
				iat: current,
				exp: current + 900,
			}),
		),
	);
	const sig = await hmacSign(`${header}.${payload}`);
	return `${header}.${payload}.${sig}`;
};

export const verifyAccessToken = async (token: string): Promise<JwtPayload | null> => {
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	const [header, payload, sig] = parts;
	const expected = await hmacSign(`${header}.${payload}`);
	if (sig !== expected) return null;
	try {
		const data = JSON.parse(new TextDecoder().decode(b64urlDecode(payload)));
		if (data.exp && data.exp < Math.floor(Date.now() / 1000)) return null;
		return data;
	} catch {
		return null;
	}
};

export const TOTP_CHALLENGE_TTL_SECONDS = 300;

export const signTotpChallenge = async (uid: string): Promise<string> => {
	const header = b64url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
	const current = Math.floor(Date.now() / 1000);
	const payload = b64url(
		encoder.encode(
			JSON.stringify({
				purpose: "totp",
				uid,
				iat: current,
				exp: current + TOTP_CHALLENGE_TTL_SECONDS,
			}),
		),
	);
	const sig = await hmacSign(`${header}.${payload}`);
	return `${header}.${payload}.${sig}`;
};

export interface TotpChallenge {
	uid: string;
}

export const verifyTotpChallenge = async (token: string): Promise<TotpChallenge | null> => {
	const payload = await verifyAccessToken(token);
	if (!payload) return null;
	const challenge = payload as JwtPayload & { purpose?: string };
	if (challenge.purpose !== "totp" || !challenge.uid) return null;
	return { uid: challenge.uid };
};

export const hashToken = (token: string): string => {
	const hash = Bun.CryptoHasher.hash("sha256", token);
	return Buffer.from(hash).toString("hex");
};

export const generateRefreshToken = (): string => `dqr_${randomBytes(32).toString("hex")}`;

export const storeRefreshToken = async (username: string, token: string): Promise<void> => {
	const db = await getDb();
	const tokenHash = hashToken(token);
	const timestamp = now();
	const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
	const id = randomBytes(16).toString("hex");
	await db
		.insert(refreshTokens)
		.values({
			id,
			username,
			tokenHash,
			expiresAt,
			createdAt: timestamp,
		})
		.execute();
};

export const validateRefreshToken = async (token: string): Promise<string | null> => {
	const db = await getDb();
	const tokenHash = hashToken(token);
	const [row] = await db
		.select()
		.from(refreshTokens)
		.where(
			and(
				eq(refreshTokens.tokenHash, tokenHash),
				isNull(refreshTokens.blacklistedAt),
				gt(refreshTokens.expiresAt, new Date()),
			),
		)
		.execute();
	return row?.username ?? null;
};

export const blacklistRefreshToken = async (token: string): Promise<void> => {
	const db = await getDb();
	const tokenHash = hashToken(token);
	const timestamp = now();
	await db
		.update(refreshTokens)
		.set({ blacklistedAt: timestamp })
		.where(eq(refreshTokens.tokenHash, tokenHash))
		.execute();
};

export const cleanupExpiredTokens = async (): Promise<void> => {
	const db = await getDb();
	await db.delete(refreshTokens).where(lt(refreshTokens.expiresAt, new Date())).execute();
};
