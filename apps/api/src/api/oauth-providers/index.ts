import { Elysia } from "elysia";
import {
	createOauthProvider,
	deleteOauthProvider,
	listOauthProviders,
	OauthProviderError,
	updateOauthProvider,
	upsertGithubProvider,
} from "../../db/repo";
import { requireInstanceAdminUser } from "../../utils/access";
import { created, fail, ok } from "../response";

export const oauthProvidersRoutes = new Elysia()
	.get("/oauth-providers", async ({ request, set }) => {
		const guard = requireInstanceAdminUser(request);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		return ok(await listOauthProviders());
	})
	.post("/oauth-providers", async ({ body, request, set }: any) => {
		const guard = requireInstanceAdminUser(request);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!body?.type || !body?.name || !body?.clientId || !body?.clientSecret) {
			set.status = 400;
			return fail("type, name, clientId, and clientSecret are required");
		}
		try {
			const provider =
				body.type === "github"
					? await upsertGithubProvider({
							name: body.name,
							clientId: body.clientId,
							clientSecret: body.clientSecret,
							enabled: body.enabled,
						})
					: await createOauthProvider({
							type: body.type,
							name: body.name,
							clientId: body.clientId,
							clientSecret: body.clientSecret,
							oidcConfig: body.oidcConfig,
							enabled: body.enabled,
						});
			return created(provider);
		} catch (err) {
			if (err instanceof OauthProviderError) {
				set.status = err.status;
				return fail(err.message);
			}
			throw err;
		}
	})
	.patch("/oauth-providers/:id", async ({ params: { id }, body, request, set }: any) => {
		const guard = requireInstanceAdminUser(request);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (body?.enabled !== undefined && typeof body.enabled !== "boolean") {
			set.status = 400;
			return fail("enabled must be a boolean");
		}
		try {
			const provider = await updateOauthProvider(id, {
				name: body?.name,
				clientId: body?.clientId,
				clientSecret: body?.clientSecret,
				oidcConfig: body?.oidcConfig,
				enabled: body?.enabled,
			});
			if (!provider) {
				set.status = 404;
				return fail("Provider not found");
			}
			return ok(provider);
		} catch (err) {
			if (err instanceof OauthProviderError) {
				set.status = err.status;
				return fail(err.message);
			}
			throw err;
		}
	})
	.delete("/oauth-providers/:id", async ({ params: { id }, request, set }) => {
		const guard = requireInstanceAdminUser(request);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!(await deleteOauthProvider(id))) {
			set.status = 404;
			return fail("Provider not found");
		}
		return ok(null, "Provider deleted");
	});
