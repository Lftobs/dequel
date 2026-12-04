import { randomUUID } from "node:crypto";
import { and, desc, eq, getTableColumns } from "drizzle-orm";
import type { CreateDomainInput, Domain, DomainTlsMode, DomainValidationStatus, SslStatus } from "../../types";
import { config } from "../../utils/config";
import { decryptValue, encryptValue } from "../../utils/crypto";
import { getDb } from "../db-provider";
import { domains, environments } from "../schema";
import { EnvironmentValidationError, getEnvironmentById } from "./environments";
import { getRowsAffected, now, pickDefined } from "./helpers";

const DOMAIN_PATCH_FIELDS = [
	"targetService",
	"targetPort",
	"cloudflareProxied",
	"tlsMode",
	"certificate",
	"basicAuthUser",
	"httpsRedirect",
	"gzip",
	"noindex",
	"wwwRedirect",
	"pathPrefix",
	"stripPrefix",
	"rawSnippet",
] as const satisfies readonly (keyof CreateDomainInput & keyof typeof domains.$inferInsert)[];

const toCertificateKeyColumns = (key: string | null | undefined) => {
	const enc = key ? encryptValue(key, config.envEncryptionKey) : null;
	return {
		certificateKeyEncrypted: enc?.encrypted ?? null,
		certificateKeyIv: enc?.iv ?? null,
		certificateKeyTag: enc?.tag ?? null,
	};
};

const toBasicAuthPasswordColumns = (password: string | null | undefined) => {
	const enc = password ? encryptValue(password, config.envEncryptionKey) : null;
	return {
		basicAuthPasswordEncrypted: enc?.encrypted ?? null,
		basicAuthPasswordIv: enc?.iv ?? null,
		basicAuthPasswordTag: enc?.tag ?? null,
	};
};

const domainSelection = {
	...getTableColumns(domains),
	environmentName: environments.name,
	environmentSlug: environments.slug,
};

const mapDomain = (
	row: typeof domains.$inferSelect & { environmentName?: string | null; environmentSlug?: string | null },
): Domain => ({
	id: row.id,
	projectId: row.projectId,
	domain: row.domain,
	type: row.type as Domain["type"],
	validationStatus: row.validationStatus as DomainValidationStatus,
	sslStatus: row.sslStatus as SslStatus,
	targetService: row.targetService ?? null,
	targetPort: row.targetPort ?? null,
	cloudflareProxied: Boolean(row.cloudflareProxied),
	tlsMode: (row.tlsMode ?? "auto") as DomainTlsMode,
	hasCustomCertificate: Boolean(row.certificate),
	basicAuthUser: row.basicAuthUser ?? null,
	hasBasicAuthPassword: Boolean(row.basicAuthPasswordEncrypted),
	httpsRedirect: Boolean(row.httpsRedirect),
	gzip: Boolean(row.gzip),
	noindex: Boolean(row.noindex),
	wwwRedirect: Boolean(row.wwwRedirect),
	pathPrefix: row.pathPrefix ?? null,
	stripPrefix: Boolean(row.stripPrefix),
	rawSnippet: row.rawSnippet ?? null,
	environmentId: row.environmentId ?? null,
	environmentName: row.environmentName ?? null,
	environmentSlug: row.environmentSlug ?? null,
	createdAt: row.createdAt.toISOString(),
	updatedAt: row.updatedAt.toISOString(),
});

type Db = Awaited<ReturnType<typeof getDb>>;

const domainQuery = (db: Db) =>
	db.select(domainSelection).from(domains).leftJoin(environments, eq(domains.environmentId, environments.id));

const resolveEnvironmentForCreate = async (input: CreateDomainInput): Promise<string | null> => {
	const environmentId = input.environmentId?.trim();
	if (!environmentId) return null;
	const env = await getEnvironmentById(environmentId);
	if (!env) throw new EnvironmentValidationError("Domain environment not found");
	if (env.projectId !== input.projectId) {
		throw new EnvironmentValidationError("Domain environment does not belong to this project");
	}
	return env.id;
};

export const createDomain = async (input: CreateDomainInput): Promise<Domain> => {
	const id = randomUUID();
	const timestamp = now();
	const environmentId = await resolveEnvironmentForCreate(input);
	const db = await getDb();
	await db
		.insert(domains)
		.values({
			id,
			projectId: input.projectId,
			domain: input.domain,
			type: input.type,
			validationStatus: "pending",
			sslStatus: "pending",
			targetService: input.targetService ?? null,
			targetPort: input.targetPort ?? null,
			cloudflareProxied: Boolean(input.cloudflareProxied),
			tlsMode: input.tlsMode ?? "auto",
			certificate: input.certificate ?? null,
			...toCertificateKeyColumns(input.certificateKey),
			basicAuthUser: input.basicAuthUser ?? null,
			...toBasicAuthPasswordColumns(input.basicAuthPassword),
			httpsRedirect: input.httpsRedirect ?? true,
			gzip: input.gzip ?? true,
			noindex: input.noindex ?? false,
			wwwRedirect: input.wwwRedirect ?? false,
			pathPrefix: input.pathPrefix ?? null,
			stripPrefix: input.stripPrefix ?? false,
			rawSnippet: input.rawSnippet ?? null,
			environmentId,
			createdAt: timestamp,
			updatedAt: timestamp,
		})
		.execute();
	const [row] = await domainQuery(db).where(eq(domains.id, id)).limit(1).execute();
	return mapDomain(row);
};

export const listDomains = async (projectId: string, environmentId?: string): Promise<Domain[]> => {
	const db = await getDb();
	const scope =
		environmentId !== undefined
			? and(eq(domains.projectId, projectId), eq(domains.environmentId, environmentId))
			: eq(domains.projectId, projectId);
	const rows = await domainQuery(db).where(scope).orderBy(desc(domains.createdAt)).execute();
	return rows.map(mapDomain);
};

export const getDomainById = async (id: string): Promise<Domain | null> => {
	const db = await getDb();
	const [row] = await domainQuery(db).where(eq(domains.id, id)).limit(1).execute();
	return row ? mapDomain(row) : null;
};

export const updateDomainValidation = async (
	id: string,
	validationStatus: DomainValidationStatus,
	sslStatus?: SslStatus,
): Promise<void> => {
	const db = await getDb();
	await db
		.update(domains)
		.set({
			validationStatus,
			...(sslStatus !== undefined ? { sslStatus } : {}),
			updatedAt: now(),
		})
		.where(eq(domains.id, id))
		.execute();
};

export const updateDomainSslStatus = async (id: string, sslStatus: SslStatus): Promise<void> => {
	const db = await getDb();
	await db.update(domains).set({ sslStatus, updatedAt: now() }).where(eq(domains.id, id)).execute();
};

export const updateDomainSettings = async (id: string, patch: Partial<CreateDomainInput>): Promise<Domain | null> => {
	const updates: Partial<typeof domains.$inferInsert> = {
		...pickDefined(patch, DOMAIN_PATCH_FIELDS),
		...(patch.certificate !== undefined && patch.certificateKey !== undefined
			? toCertificateKeyColumns(patch.certificateKey)
			: {}),
		...(patch.basicAuthPassword !== undefined ? toBasicAuthPasswordColumns(patch.basicAuthPassword) : {}),
		updatedAt: now(),
	};
	const db = await getDb();
	const result = await db.update(domains).set(updates).where(eq(domains.id, id)).execute();
	if (getRowsAffected(result) === 0) return null;
	return getDomainById(id);
};

export const updateDomainEnvironment = async (id: string, environmentId: string): Promise<Domain | null> => {
	const env = await getEnvironmentById(environmentId.trim());
	if (!env) throw new EnvironmentValidationError("Domain environment not found");
	const db = await getDb();
	const [domain] = await db.select({ projectId: domains.projectId }).from(domains).where(eq(domains.id, id)).execute();
	if (!domain) return null;
	if (domain.projectId !== env.projectId) {
		throw new EnvironmentValidationError("Domain environment does not belong to this project");
	}
	await db.update(domains).set({ environmentId: env.id, updatedAt: now() }).where(eq(domains.id, id)).execute();
	return getDomainById(id);
};

export const getDomainSecrets = async (
	id: string,
): Promise<{ certificate: string | null; certificateKey: string | null; basicAuthPassword: string | null }> => {
	const db = await getDb();
	const [row] = await db.select().from(domains).where(eq(domains.id, id)).execute();
	if (!row) return { certificate: null, certificateKey: null, basicAuthPassword: null };
	const decrypt = (encrypted: string | null, iv: string | null, tag: string | null) => {
		if (!encrypted || !iv || !tag) return null;
		try {
			return decryptValue(encrypted, iv, tag, config.envEncryptionKey);
		} catch {
			return null;
		}
	};
	return {
		certificate: row.certificate ?? null,
		certificateKey: decrypt(row.certificateKeyEncrypted, row.certificateKeyIv, row.certificateKeyTag),
		basicAuthPassword: decrypt(row.basicAuthPasswordEncrypted, row.basicAuthPasswordIv, row.basicAuthPasswordTag),
	};
};

export const deleteDomain = async (id: string): Promise<boolean> => {
	const db = await getDb();
	return getRowsAffected(await db.delete(domains).where(eq(domains.id, id)).execute()) > 0;
};
