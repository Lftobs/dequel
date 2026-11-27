import { randomBytes } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { hashToken } from "../../utils/auth";
import { config } from "../../utils/config";
import { decryptValue, encryptValue } from "../../utils/crypto";
import { generateTotpSecret, verifyTotp } from "../../utils/totp";
import { getDb } from "../db-provider";
import { users } from "../schema";
import { now } from "./helpers";

const RECOVERY_CODE_COUNT = 10;
const RECOVERY_CODE_PATTERN = /^dqr-[0-9a-f]{16}$/;

export class TotpError extends Error {
	status: number;

	constructor(message: string, status = 400) {
		super(message);
		this.name = "TotpError";
		this.status = status;
	}
}

interface TotpRow {
	id: string;
	username: string;
	totpSecretEncrypted: string | null;
	totpSecretIv: string | null;
	totpSecretTag: string | null;
	totpEnabledAt: Date | null;
	recoveryCodes: string[];
	totpLastUsedStep: number | null;
}

const getTotpRow = async (userId: string): Promise<TotpRow | null> => {
	const db = await getDb();
	const [row] = await db
		.select({
			id: users.id,
			username: users.username,
			totpSecretEncrypted: users.totpSecretEncrypted,
			totpSecretIv: users.totpSecretIv,
			totpSecretTag: users.totpSecretTag,
			totpEnabledAt: users.totpEnabledAt,
			recoveryCodes: users.recoveryCodes,
			totpLastUsedStep: users.totpLastUsedStep,
		})
		.from(users)
		.where(eq(users.id, userId))
		.execute();
	return row ?? null;
};

const getStoredSecret = (row: TotpRow): string => {
	if (!row.totpSecretEncrypted || !row.totpSecretIv || !row.totpSecretTag) {
		throw new TotpError("No setup in progress. Start setup first.");
	}
	return decryptValue(row.totpSecretEncrypted, row.totpSecretIv, row.totpSecretTag, config.envEncryptionKey);
};

export interface TotpState {
	totpEnabled: boolean;
}

export const getUserTotpState = async (userId: string): Promise<TotpState> => {
	const row = await getTotpRow(userId);
	return { totpEnabled: Boolean(row?.totpEnabledAt) };
};

export interface TotpSetup {
	secret: string;
	otpauthUri: string;
}

export const setupTotpSecret = async (userId: string): Promise<TotpSetup> => {
	const row = await getTotpRow(userId);
	if (!row) throw new TotpError("User not found", 404);
	if (row.totpEnabledAt) {
		throw new TotpError("Two-factor auth is already enabled. Disable it before starting a new setup.");
	}
	const secret = generateTotpSecret();
	const encrypted = encryptValue(secret, config.envEncryptionKey);
	const db = await getDb();
	await db
		.update(users)
		.set({
			totpSecretEncrypted: encrypted.encrypted,
			totpSecretIv: encrypted.iv,
			totpSecretTag: encrypted.tag,
			updatedAt: now(),
		})
		.where(eq(users.id, userId))
		.execute();
	const label = encodeURIComponent(`Dequel:${row.username}`);
	const issuer = encodeURIComponent("Dequel");
	return { secret, otpauthUri: `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}` };
};

export const enableTotp = async (userId: string, code: string): Promise<string[]> => {
	const row = await getTotpRow(userId);
	if (!row) throw new TotpError("User not found", 404);
	if (row.totpEnabledAt) throw new TotpError("Two-factor auth is already enabled");
	const secret = getStoredSecret(row);
	const result = verifyTotp(secret, code, row.totpLastUsedStep);
	if (!result.valid) throw new TotpError("Invalid verification code", 401);
	const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, () => `dqr-${randomBytes(8).toString("hex")}`);
	const db = await getDb();
	await db
		.update(users)
		.set({
			totpEnabledAt: now(),
			totpLastUsedStep: result.step,
			recoveryCodes: recoveryCodes.map((value) => hashToken(value)),
			updatedAt: now(),
		})
		.where(eq(users.id, userId))
		.execute();
	return recoveryCodes;
};

export const disableTotp = async (userId: string, code: string): Promise<boolean> => {
	const row = await getTotpRow(userId);
	if (!row) throw new TotpError("User not found", 404);
	if (!row.totpEnabledAt) throw new TotpError("Two-factor auth is not enabled");
	const secret = getStoredSecret(row);
	const result = verifyTotp(secret, code);
	if (!result.valid) throw new TotpError("Invalid verification code", 401);
	const db = await getDb();
	await db
		.update(users)
		.set({
			totpSecretEncrypted: null,
			totpSecretIv: null,
			totpSecretTag: null,
			totpEnabledAt: null,
			recoveryCodes: [],
			totpLastUsedStep: null,
			updatedAt: now(),
		})
		.where(eq(users.id, userId))
		.execute();
	return true;
};

export const consumeTotpCode = async (userId: string, code: string): Promise<boolean> => {
	const row = await getTotpRow(userId);
	if (!row?.totpEnabledAt) return false;
	const secret = getStoredSecret(row);
	const result = verifyTotp(secret, code, row.totpLastUsedStep);
	if (!result.valid) return false;
	const db = await getDb();
	const claimed = await db
		.update(users)
		.set({ totpLastUsedStep: result.step, updatedAt: now() })
		.where(and(eq(users.id, userId), or(isNull(users.totpLastUsedStep), lt(users.totpLastUsedStep, result.step))))
		.returning({ id: users.id })
		.execute();
	return claimed.length > 0;
};

export const consumeRecoveryCode = async (userId: string, code: string): Promise<boolean> => {
	const normalized = (code ?? "").trim().toLowerCase();
	if (!RECOVERY_CODE_PATTERN.test(normalized)) return false;
	const hash = hashToken(normalized);
	const db = await getDb();
	const [row] = await db
		.select({ recoveryCodes: users.recoveryCodes })
		.from(users)
		.where(eq(users.id, userId))
		.execute();
	if (!row || !row.recoveryCodes.includes(hash)) return false;
	const remaining = row.recoveryCodes.filter((stored) => stored !== hash);
	const consumed = await db
		.update(users)
		.set({ recoveryCodes: remaining, updatedAt: now() })
		.where(and(eq(users.id, userId), sql`${users.recoveryCodes} @> ${JSON.stringify([hash])}::jsonb`))
		.returning({ id: users.id })
		.execute();
	return consumed.length > 0;
};
