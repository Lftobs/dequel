import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type {
	FindOrCreateOauthUserInput,
	OauthProvider,
	OauthProviderType,
	OidcConfig,
	PublicOauthProvider,
	User,
} from "../../types";
import { config } from "../../utils/config";
import { decryptValue, encryptValue } from "../../utils/crypto";
import { getDb } from "../db-provider";
import { oauthProviders, users } from "../schema";
import { isUniqueViolation, getRowsAffected, now } from "./helpers";
import { getUserByUsername, mapUser } from "./users";

const PROVIDER_TYPES = new Set(["github", "oidc"]);
const USERNAME_BASE_MAX = 32;
const USERNAME_SUFFIX_ATTEMPTS = 1000;

export class OauthProviderError extends Error {
	status: number;

	constructor(message: string, status = 400) {
		super(message);
		this.name = "OauthProviderError";
		this.status = status;
	}
}

export interface OidcConfigInput {
	authorizationEndpoint?: string;
	tokenEndpoint?: string;
	userinfoEndpoint?: string;
	scopes?: string;
}

const normalizeOidcConfig = (config: OidcConfigInput): OidcConfig => {
	const merged: OidcConfig = {
		authorizationEndpoint: config.authorizationEndpoint?.trim() ?? "",
		tokenEndpoint: config.tokenEndpoint?.trim() ?? "",
		userinfoEndpoint: config.userinfoEndpoint?.trim() ?? "",
		scopes: config.scopes?.trim() || "openid profile email",
	};
	if (!merged.authorizationEndpoint || !merged.tokenEndpoint || !merged.userinfoEndpoint) {
		throw new OauthProviderError("OIDC providers require authorizationEndpoint, tokenEndpoint, and userinfoEndpoint");
	}
	return merged;
};

const mapProvider = (row: typeof oauthProviders.$inferSelect): OauthProvider => ({
	id: row.id,
	type: row.type as OauthProviderType,
	name: row.name,
	clientId: row.clientId,
	hasClientSecret: Boolean(row.clientSecretEncrypted && row.clientSecretIv && row.clientSecretTag),
	oidcConfig: row.oidcConfig ?? null,
	enabled: row.enabled,
	createdAt: row.createdAt.toISOString(),
	updatedAt: row.updatedAt.toISOString(),
});

const getProviderRow = async (id: string): Promise<typeof oauthProviders.$inferSelect | null> => {
	const db = await getDb();
	const [row] = await db.select().from(oauthProviders).where(eq(oauthProviders.id, id)).execute();
	return row ?? null;
};

export const listOauthProviders = async (): Promise<OauthProvider[]> => {
	const db = await getDb();
	const rows = await db.select().from(oauthProviders).orderBy(asc(oauthProviders.createdAt)).execute();
	return rows.map(mapProvider);
};

export const getOauthProviderById = async (id: string): Promise<OauthProvider | null> => {
	const row = await getProviderRow(id);
	return row ? mapProvider(row) : null;
};

export const getEnabledProvidersPublic = async (): Promise<PublicOauthProvider[]> => {
	const db = await getDb();
	const rows = await db
		.select({ id: oauthProviders.id, type: oauthProviders.type, name: oauthProviders.name })
		.from(oauthProviders)
		.where(eq(oauthProviders.enabled, true))
		.orderBy(asc(oauthProviders.createdAt))
		.execute();
	return rows.map((row) => ({ ...row, type: row.type as OauthProviderType, enabled: true }));
};

export const getOauthProviderCredentials = async (
	id: string,
): Promise<{ clientId: string; clientSecret: string } | null> => {
	const row = await getProviderRow(id);
	if (!row?.clientSecretEncrypted || !row.clientSecretIv || !row.clientSecretTag) return null;
	try {
		return {
			clientId: row.clientId,
			clientSecret: decryptValue(
				row.clientSecretEncrypted,
				row.clientSecretIv,
				row.clientSecretTag,
				config.envEncryptionKey,
			),
		};
	} catch {
		return null;
	}
};

export const createOauthProvider = async (input: {
	type: string;
	name: string;
	clientId: string;
	clientSecret: string;
	oidcConfig?: OidcConfigInput | null;
	enabled?: boolean;
}): Promise<OauthProvider> => {
	if (!PROVIDER_TYPES.has(input.type)) throw new OauthProviderError("type must be github or oidc");
	const name = input.name?.trim();
	if (!name) throw new OauthProviderError("name is required");
	const clientId = input.clientId?.trim();
	if (!clientId) throw new OauthProviderError("clientId is required");
	if (!input.clientSecret) throw new OauthProviderError("clientSecret is required");
	const oidcConfig = input.type === "oidc" ? normalizeOidcConfig(input.oidcConfig ?? {}) : null;
	const enc = encryptValue(input.clientSecret, config.envEncryptionKey);
	const id = randomUUID();
	const timestamp = now();
	const db = await getDb();
	try {
		await db
			.insert(oauthProviders)
			.values({
				id,
				type: input.type,
				name,
				clientId,
				clientSecretEncrypted: enc.encrypted,
				clientSecretIv: enc.iv,
				clientSecretTag: enc.tag,
				oidcConfig,
				enabled: input.enabled ?? true,
				createdAt: timestamp,
				updatedAt: timestamp,
			})
			.execute();
	} catch (err) {
		if (isUniqueViolation(err)) throw new OauthProviderError("A provider with this name already exists", 409);
		throw err;
	}
	const created = await getOauthProviderById(id);
	return created!;
};

export const updateOauthProvider = async (
	id: string,
	patch: {
		name?: string;
		clientId?: string;
		clientSecret?: string;
		oidcConfig?: OidcConfigInput | null;
		enabled?: boolean;
	},
): Promise<OauthProvider | null> => {
	const existing = await getProviderRow(id);
	if (!existing) return null;
	const updates: Record<string, unknown> = { updatedAt: now() };
	if (patch.name !== undefined) {
		const name = patch.name?.trim();
		if (!name) throw new OauthProviderError("name is required");
		updates.name = name;
	}
	if (patch.clientId !== undefined) {
		const clientId = patch.clientId?.trim();
		if (!clientId) throw new OauthProviderError("clientId is required");
		updates.clientId = clientId;
	}
	if (patch.clientSecret) {
		const enc = encryptValue(patch.clientSecret, config.envEncryptionKey);
		updates.clientSecretEncrypted = enc.encrypted;
		updates.clientSecretIv = enc.iv;
		updates.clientSecretTag = enc.tag;
	}
	if (patch.enabled !== undefined) {
		if (typeof patch.enabled !== "boolean") throw new OauthProviderError("enabled must be a boolean");
		updates.enabled = patch.enabled;
	}
	if (patch.oidcConfig !== undefined && existing.type === "oidc") {
		const current = existing.oidcConfig ?? {
			authorizationEndpoint: "",
			tokenEndpoint: "",
			userinfoEndpoint: "",
			scopes: "",
		};
		updates.oidcConfig = normalizeOidcConfig({ ...current, ...patch.oidcConfig });
	}
	const db = await getDb();
	try {
		await db.update(oauthProviders).set(updates).where(eq(oauthProviders.id, id)).execute();
	} catch (err) {
		if (isUniqueViolation(err)) throw new OauthProviderError("A provider with this name already exists", 409);
		throw err;
	}
	return getOauthProviderById(id);
};

export const deleteOauthProvider = async (id: string): Promise<boolean> => {
	const db = await getDb();
	const result = await db.delete(oauthProviders).where(eq(oauthProviders.id, id)).execute();
	return getRowsAffected(result) > 0;
};

export const upsertGithubProvider = async (input: {
	name?: string;
	clientId: string;
	clientSecret: string;
	enabled?: boolean;
}): Promise<OauthProvider> => {
	const db = await getDb();
	const [existing] = await db
		.select()
		.from(oauthProviders)
		.where(eq(oauthProviders.type, "github"))
		.orderBy(asc(oauthProviders.createdAt))
		.limit(1)
		.execute();
	if (existing) {
		const updated = await updateOauthProvider(existing.id, {
			name: input.name?.trim() || undefined,
			clientId: input.clientId,
			clientSecret: input.clientSecret,
			enabled: input.enabled,
		});
		return updated!;
	}
	return createOauthProvider({
		type: "github",
		name: input.name?.trim() || "GitHub",
		clientId: input.clientId,
		clientSecret: input.clientSecret,
		enabled: input.enabled,
	});
};

const deriveUsername = (username: string | null | undefined, email: string | null | undefined): string => {
	const raw = (username?.trim() || email?.split("@")[0] || "user").toLowerCase();
	const cleaned = raw.replace(/[^a-z0-9._-]/g, "").replace(/^[._-]+/, "");
	return (cleaned || "user").slice(0, USERNAME_BASE_MAX);
};

const getLinkedUser = async (providerId: string, subject: string): Promise<User | null> => {
	const db = await getDb();
	const [row] = await db
		.select()
		.from(users)
		.where(and(eq(users.oauthProvider, providerId), eq(users.oauthSubject, subject)))
		.execute();
	return row ? mapUser(row) : null;
};

export const findOrCreateOauthUser = async (input: FindOrCreateOauthUserInput): Promise<User> => {
	const subject = String(input.subject ?? "").trim();
	if (!subject) throw new OauthProviderError("Provider subject is required");
	const linked = await getLinkedUser(input.provider.id, subject);
	if (linked) return linked;
	const base = deriveUsername(input.username, input.email);
	const db = await getDb();
	for (let attempt = 0; attempt <= USERNAME_SUFFIX_ATTEMPTS; attempt++) {
		const candidate = attempt === 0 ? base : `${base}${attempt}`;
		if (await getUserByUsername(candidate)) continue;
		const id = randomUUID();
		const timestamp = now();
		try {
			await db
				.insert(users)
				.values({
					id,
					username: candidate,
					displayName: input.displayName?.trim() || null,
					email: input.email?.trim().toLowerCase() || null,
					passwordHash: null,
					authProvider: input.provider.type,
					instanceRole: "member",
					oauthProvider: input.provider.id,
					oauthSubject: subject,
					createdAt: timestamp,
					updatedAt: timestamp,
				})
				.execute();
		} catch (err) {
			if (isUniqueViolation(err)) {
				const raced = await getLinkedUser(input.provider.id, subject);
				if (raced) return raced;
				continue;
			}
			throw err;
		}
		const [row] = await db.select().from(users).where(eq(users.id, id)).execute();
		return mapUser(row);
	}
	throw new OauthProviderError("Unable to derive a unique username for the provider identity");
};
