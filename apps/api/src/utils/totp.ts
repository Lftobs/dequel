import { createHmac, randomBytes } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_WINDOW = 1;
export const TOTP_SECRET_BYTES = 20;

export const base32Decode = (input: string): Uint8Array => {
	const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
	let bits = 0;
	let value = 0;
	const bytes: number[] = [];
	for (const char of clean) {
		const index = BASE32_ALPHABET.indexOf(char);
		if (index === -1) continue;
		value = (value << 5) | index;
		bits += 5;
		if (bits >= 8) {
			bits -= 8;
			bytes.push((value >>> bits) & 0xff);
		}
	}
	return Uint8Array.from(bytes);
};

export const base32Encode = (bytes: Uint8Array): string => {
	let bits = 0;
	let value = 0;
	let output = "";
	for (const byte of bytes) {
		value = (value << 8) | byte;
		bits += 8;
		while (bits >= 5) {
			bits -= 5;
			output += BASE32_ALPHABET[(value >>> bits) & 31];
		}
	}
	if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
	return output;
};

export const currentTotpStep = (atMs: number = Date.now()): number => Math.floor(atMs / 1000 / TOTP_STEP_SECONDS);

const hmacSha1Digest = (key: Uint8Array, step: number): Buffer => {
	const message = Buffer.alloc(8);
	message.writeUInt32BE(Math.floor(step / 0x100000000), 0);
	message.writeUInt32BE(step >>> 0, 4);
	return createHmac("sha1", Buffer.from(key)).update(message).digest();
};

const codeForKeyAtStep = (key: Uint8Array, step: number): string => {
	const digest = hmacSha1Digest(key, step);
	const offset = digest[digest.length - 1] & 0x0f;
	const binary =
		((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
	return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
};

export const totpCodeForStep = (secret: string, step: number): string => codeForKeyAtStep(base32Decode(secret), step);

export const generateTotpSecret = (): string => base32Encode(randomBytes(TOTP_SECRET_BYTES));

export interface TotpVerification {
	valid: boolean;
	step: number | null;
}

export const verifyTotp = (
	secret: string,
	code: string,
	lastUsedStep: number | null = null,
	atStep: number = currentTotpStep(),
): TotpVerification => {
	const normalized = (code ?? "").replace(/\s+/g, "");
	if (!new RegExp(`^\\d{${TOTP_DIGITS}}$`).test(normalized)) return { valid: false, step: null };
	const key = base32Decode(secret);
	for (let step = atStep + TOTP_WINDOW; step >= atStep - TOTP_WINDOW; step--) {
		if (codeForKeyAtStep(key, step) !== normalized) continue;
		if (lastUsedStep !== null && step <= lastUsedStep) return { valid: false, step: null };
		return { valid: true, step };
	}
	return { valid: false, step: null };
};
