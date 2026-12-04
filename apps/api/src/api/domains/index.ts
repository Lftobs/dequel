import { promises as dns } from "node:dns";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { Elysia } from "elysia";
import {
	createDomain,
	deleteDomain,
	EnvironmentValidationError,
	getDomainById,
	getProjectById,
	listDomains,
	resolveRequestedEnvironmentId,
	updateDomainEnvironment,
	updateDomainSettings,
	updateDomainValidation,
} from "../../db/repo";
import { reconcileProjectRoute } from "../../orchestrator/route-reconcile";
import { guardEnvironmentAccess, guardProjectAccess } from "../../utils/access";
import { config } from "../../utils/config";
import { isPort, SERVICE_NAME_RE } from "../../utils/validate";
import { auditRequest } from "../audit";
import { created, fail, ok } from "../response";

const readScopeParams = (query: unknown) => {
	const input = (typeof query === "object" && query !== null ? query : {}) as Record<string, unknown>;
	return {
		environmentId: typeof input.environmentId === "string" ? input.environmentId.trim() : "",
		environment: typeof input.environment === "string" ? input.environment.trim() : "",
	};
};

const guardDomainAccess = (
	request: Request,
	domain: { projectId: string; environmentId: string | null },
	capability: "read" | "develop",
) =>
	domain.environmentId
		? guardEnvironmentAccess(request, domain.environmentId, capability, "Domain not found")
		: guardProjectAccess(request, domain.projectId, capability, "Domain not found");

const resolveListScope = async (projectId: string, query: unknown): Promise<string | undefined> => {
	const scope = readScopeParams(query);
	if (scope.environmentId) {
		return (await resolveRequestedEnvironmentId({ projectId, environmentId: scope.environmentId })) ?? undefined;
	}
	if (scope.environment) {
		return (await resolveRequestedEnvironmentId({ projectId, environment: scope.environment })) ?? undefined;
	}
	return undefined;
};

const PRIVATE_IP_RANGES = [
	/^10\./,
	/^172\.(1[6-9]|2\d|3[01])\./,
	/^192\.168\./,
	/^127\./,
	/^169\.254\./,
	/^::1$/,
	/^fc00:/,
	/^fe80:/,
];

const isPrivateIp = (ip: string): boolean => PRIVATE_IP_RANGES.some((re) => re.test(ip));

const checkDns = async (domain: string): Promise<{ ok: boolean; ip?: string }> => {
	try {
		const ips = await dns.resolve4(domain);
		const publicIp = ips.find((ip) => !isPrivateIp(ip));
		if (!publicIp) return { ok: false };
		return { ok: true, ip: publicIp };
	} catch {
		return { ok: false };
	}
};

const checkTls = async (domain: string): Promise<boolean> => {
	try {
		const res = await fetch(`https://${domain}`, {
			method: "HEAD",
			signal: AbortSignal.timeout(5000),
			redirect: "error",
		});
		return res.ok || res.status < 500;
	} catch {
		return false;
	}
};

export const domainsRoutes = new Elysia()
	.get("/projects/:id/domains", async ({ params, query, request, set }: any) => {
		try {
			const scope = readScopeParams(query);
			const guard = scope.environmentId
				? await guardEnvironmentAccess(request, scope.environmentId, "read")
				: await guardProjectAccess(request, params.id, "read");
			if (guard) {
				set.status = guard.status;
				return fail(guard.message);
			}
			const environmentId = await resolveListScope(params.id, query);
			return ok(await listDomains(params.id, environmentId));
		} catch (error) {
			if (error instanceof EnvironmentValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.get("/projects/:id/domains/status", async ({ params, request, set }) => {
		const guard = await guardProjectAccess(request, params.id, "read");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const project = await getProjectById(params.id);
		if (!project) {
			set.status = 404;
			return fail("Project not found");
		}
		const domains = await listDomains(params.id);
		const results = await Promise.all(
			domains.map(async (d) => {
				const [dnsResult, tlsOk] = await Promise.all([checkDns(d.domain), checkTls(d.domain)]);
				return {
					domain: d.domain,
					dnsOk: dnsResult.ok,
					tlsOk,
					serverIp: dnsResult.ip ?? null,
					lastChecked: new Date().toISOString(),
				};
			}),
		);
		return ok(results);
	})
	.post("/projects/:id/domains", async ({ params, body, request, set }: any) => {
		const requestedEnvironmentId =
			typeof body?.environmentId === "string" && body.environmentId.trim() ? String(body.environmentId).trim() : "";
		const guard = requestedEnvironmentId
			? await guardEnvironmentAccess(request, requestedEnvironmentId, "develop")
			: await guardProjectAccess(request, params.id, "develop");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!body?.domain) {
			set.status = 400;
			return fail("domain is required");
		}
		if (body.targetService && !SERVICE_NAME_RE.test(String(body.targetService))) {
			set.status = 400;
			return fail("targetService may only contain letters, numbers, underscores and hyphens");
		}
		const targetPort = body.targetPort ? Number(body.targetPort) : null;
		if (targetPort !== null && !isPort(targetPort)) {
			set.status = 400;
			return fail("targetPort must be an integer between 1 and 65535");
		}
		if (body.tlsMode && !["auto", "custom", "dns"].includes(body.tlsMode)) {
			set.status = 400;
			return fail("tlsMode must be auto, custom, or dns");
		}
		if (body.tlsMode === "custom" && (!body.certificate || !body.certificateKey)) {
			set.status = 400;
			return fail("certificate and certificateKey are required for custom TLS");
		}
		if (body.basicAuthUser && !body.basicAuthPassword) {
			set.status = 400;
			return fail("basicAuthPassword is required when basicAuthUser is set");
		}
		let environmentId: string | null;
		try {
			environmentId = await resolveRequestedEnvironmentId({
				projectId: params.id,
				environmentId: typeof body?.environmentId === "string" ? body.environmentId.trim() : undefined,
				environment: typeof body?.environment === "string" ? body.environment.trim() : undefined,
			});
		} catch (error) {
			if (error instanceof EnvironmentValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
		const domain = await createDomain({
			projectId: params.id,
			domain: body.domain,
			type: body.type ?? "custom",
			environmentId,
			targetService: body.targetService || null,
			targetPort,
			cloudflareProxied: Boolean(body.cloudflareProxied),
			tlsMode: body.tlsMode ?? "auto",
			certificate: body.certificate || null,
			certificateKey: body.certificateKey || null,
			basicAuthUser: body.basicAuthUser || null,
			basicAuthPassword: body.basicAuthPassword || null,
			httpsRedirect: body.httpsRedirect ?? true,
			gzip: body.gzip ?? true,
			noindex: Boolean(body.noindex),
			wwwRedirect: Boolean(body.wwwRedirect),
			pathPrefix: body.pathPrefix || null,
			stripPrefix: Boolean(body.stripPrefix),
			rawSnippet: body.rawSnippet || null,
		});
		const { validateDomain, resolveServerIp } = await import("../../utils/dns");
		const project = await getProjectById(params.id);
		resolveServerIp().then((ip) => {
			if (!ip) return;
			validateDomain(body.domain, ip, project?.baseDomain).then((valid) => {
				if (valid) {
					updateDomainValidation(domain.id, "verified", "provisioned");
					reconcileProjectRoute(params.id).catch((error) =>
						console.error("[Domains] Failed to apply route after verification:", error),
					);
				}
			});
		});
		await auditRequest(request, {
			action: "domain.created",
			resourceType: "domain",
			resourceId: domain.id,
			details: { domain: domain.domain, projectId: params.id, tlsMode: domain.tlsMode },
		});
		return created(domain);
	})
	.get("/domains/:id", async ({ params: { id }, request, set }) => {
		const domain = await getDomainById(id);
		if (!domain) {
			set.status = 404;
			return fail("Domain not found");
		}
		const guard = await guardDomainAccess(request, domain, "read");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		return ok(domain);
	})
	.post("/domains/:id/verify", async ({ params: { id }, request, set }) => {
		const domain = await getDomainById(id);
		if (!domain) {
			set.status = 404;
			return fail("Domain not found");
		}
		const guard = await guardDomainAccess(request, domain, "develop");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const { validateDomain, resolveServerIp } = await import("../../utils/dns");
		const project = await getProjectById(domain.projectId);
		const ip = await resolveServerIp();
		if (!ip) {
			set.status = 500;
			return fail("Could not determine server IP");
		}
		const valid = await validateDomain(domain.domain, ip, project?.baseDomain);
		const validationStatus = valid ? "verified" : "failed";
		await updateDomainValidation(id, validationStatus, valid ? "provisioned" : "pending");
		if (valid) {
			const { addToCaddyRoute } = await import("../../utils/domain-verifier");
			await addToCaddyRoute(domain.domain, domain.projectId, project?.name ?? "");
		}
		return ok({
			domain: domain.domain,
			validationStatus,
			serverIp: ip,
		});
	})
	.patch("/domains/:id", async ({ params: { id }, body, request, set }: any) => {
		const existing = await getDomainById(id);
		if (!existing) {
			set.status = 404;
			return fail("Domain not found");
		}
		const guard = await guardDomainAccess(request, existing, "develop");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (body?.tlsMode && !["auto", "custom", "dns"].includes(body.tlsMode)) {
			set.status = 400;
			return fail("tlsMode must be auto, custom, or dns");
		}
		if (body?.targetPort) {
			const port = Number(body.targetPort);
			if (!isPort(port)) {
				set.status = 400;
				return fail("targetPort must be an integer between 1 and 65535");
			}
		}
		const patchEnvironmentId = typeof body?.environmentId === "string" ? body.environmentId.trim() : "";
		const patchEnvironmentSlug = typeof body?.environment === "string" ? body.environment.trim() : "";
		if (patchEnvironmentId || patchEnvironmentSlug) {
			try {
				const environmentId = await resolveRequestedEnvironmentId({
					projectId: existing.projectId,
					environmentId: patchEnvironmentId || undefined,
					environment: patchEnvironmentSlug || undefined,
				});
				if (environmentId) await updateDomainEnvironment(id, environmentId);
			} catch (error) {
				if (error instanceof EnvironmentValidationError) {
					set.status = 400;
					return fail(error.message);
				}
				throw error;
			}
		}
		const updated = await updateDomainSettings(id, {
			targetService: body?.targetService,
			targetPort: body?.targetPort ? Number(body.targetPort) : body?.targetPort === null ? null : undefined,
			cloudflareProxied: body?.cloudflareProxied,
			tlsMode: body?.tlsMode,
			certificate: body?.certificate,
			certificateKey: body?.certificateKey,
			basicAuthUser: body?.basicAuthUser,
			basicAuthPassword: body?.basicAuthPassword,
			httpsRedirect: body?.httpsRedirect,
			gzip: body?.gzip,
			noindex: body?.noindex,
			wwwRedirect: body?.wwwRedirect,
			pathPrefix: body?.pathPrefix,
			stripPrefix: body?.stripPrefix,
			rawSnippet: body?.rawSnippet,
		});
		const project = await getProjectById(existing.projectId);
		if (project) {
			await reconcileProjectRoute(existing.projectId);
		}
		await auditRequest(request, {
			action: "domain.updated",
			resourceType: "domain",
			resourceId: id,
			details: { domain: existing.domain, fields: Object.keys(body ?? {}) },
		});
		return ok(updated);
	})
	.delete("/domains/:id", async ({ params: { id }, request, set }) => {
		const domain = await getDomainById(id);
		if (!domain) {
			set.status = 404;
			return fail("Domain not found");
		}
		const guard = await guardDomainAccess(request, domain, "develop");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		await deleteDomain(id);
		await reconcileProjectRoute(domain.projectId);
		const safeName = domain.domain.replace(/[^a-z0-9.-]/gi, "_");
		await unlink(join(config.caddyRoutesDir, `${safeName}.crt`)).catch(() => {});
		await unlink(join(config.caddyRoutesDir, `${safeName}.key`)).catch(() => {});
		await auditRequest(request, {
			action: "domain.deleted",
			resourceType: "domain",
			resourceId: id,
			details: { domain: domain.domain, projectId: domain.projectId },
		});
		return ok(null, "Domain deleted");
	});
