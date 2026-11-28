import { Elysia } from "elysia";
import {
	createDeployment,
	createGithubSession,
	deleteGithubSession,
	getGithubIntegration,
	getGithubSession,
	listProjects,
	setGithubIntegration,
} from "../../db/repo";
import { orchestrator } from "../../orchestrator";
import { WATCH_PATHS_SKIP_REASON, extractGithubChangedFiles, matchesWatchPaths } from "../../utils/watch-paths";
import { fail, ok } from "../response";

const validateToken = async (token: string): Promise<boolean> => {
	try {
		const res = await fetch("https://api.github.com/user", {
			headers: { Authorization: `Bearer ${token}`, "User-Agent": "dequel" },
		});
		return res.ok;
	} catch {
		return true;
	}
};

const getSession = async (cookie: string | null): Promise<string | null> => {
	if (!cookie) return null;
	const match = cookie.match(/github_session=([^;]+)/);
	if (!match) return null;
	const token = await getGithubSession(match[1]);
	if (!token) return null;
	const valid = await validateToken(token);
	if (!valid) {
		await deleteGithubSession(match[1]);
		return null;
	}
	return token;
};

const createSession = async (token: string): Promise<string> => {
	const id = crypto.randomUUID();
	await createGithubSession(id, token);
	return id;
};

const publicUrl = (request: Request): URL => {
	const proto = request.headers.get("x-forwarded-proto") || "http";
	const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "localhost";
	return new URL(`${proto}://${host}${new URL(request.url).pathname}`);
};

const describeGithubError = (err: unknown): { status: number; message: string } => {
	const raw = err instanceof Error ? err.message : String(err);
	const match = raw.match(/^GitHub API error (\d+): (.*)$/s);
	if (!match) return { status: 502, message: raw };
	const status = Number(match[1]);
	if (status === 403 && /not accessible by integration/i.test(match[2])) {
		return {
			status: 502,
			message:
				"GitHub App is missing the 'Webhooks' repository permission. In your GitHub App settings, go to Permissions & events and set Webhooks to Read and write, approve the new permission, then try again.",
		};
	}
	return { status: 502, message: `GitHub API error ${status}: ${match[2]}` };
};

const fetchGitHub = async (path: string, token: string) => {
	const res = await fetch(`https://api.github.com${path}`, {
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/vnd.github.v3+json",
			"User-Agent": "dequel",
		},
	});
	if (!res.ok) {
		const err = await res.text();
		throw new Error(`GitHub API error ${res.status}: ${err}`);
	}
	return res.json();
};

const fetchGitHubWithBody = async (path: string, token: string, method: string, body?: unknown) => {
	const res = await fetch(`https://api.github.com${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/vnd.github.v3+json",
			"Content-Type": "application/json",
			"User-Agent": "dequel",
		},
		body: body ? JSON.stringify(body) : undefined,
	});
	if (!res.ok) {
		const err = await res.text();
		throw new Error(`GitHub API error ${res.status}: ${err}`);
	}
	if (res.status === 204) return null;
	return res.json();
};

export const githubRoutes = new Elysia({ prefix: "/github" })
	.get("/integration", async () => {
		const integration = await getGithubIntegration();
		if (!integration) return ok({ configured: false });
		return ok({
			configured: true,
			clientId: integration.clientId,
			appName: integration.appName,
			hasWebhookSecret: !!integration.webhookSecret,
		});
	})

	.put("/integration", async ({ body, set }: any) => {
		if (!body?.clientId || !body?.clientSecret) {
			set.status = 400;
			return fail("clientId and clientSecret are required");
		}
		await setGithubIntegration({
			clientId: body.clientId,
			clientSecret: body.clientSecret,
			appName: body.appName,
			webhookSecret: body.webhookSecret,
		});
		return ok(null, "GitHub integration configured");
	})
	.get("/auth-url", async ({ request, set }) => {
		const integration = await getGithubIntegration();
		if (!integration) {
			set.status = 400;
			return fail("GitHub integration not configured");
		}
		const url = publicUrl(request);
		const redirectUri = `${url.protocol}//${url.host}/api/github/callback`;
		const state = crypto.randomUUID();
		const params = new URLSearchParams({
			client_id: integration.clientId,
			redirect_uri: redirectUri,
			scope: "repo,read:org,admin:repo_hook",
			state,
		});
		return ok({ url: `https://github.com/login/oauth/authorize?${params}` });
	})

	.get("/callback", async ({ request, query, set }) => {
		const { code, state } = query as Record<string, string>;
		if (!code) {
			set.status = 400;
			return fail("Missing code parameter");
		}
		const integration = await getGithubIntegration();
		if (!integration) {
			set.status = 400;
			return fail("GitHub integration not configured");
		}
		const url = publicUrl(request);
		const origin = url.origin;
		const redirectUri = `${origin}/api/github/callback`;

		const res = await fetch("https://github.com/login/oauth/access_token", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json",
			},
			body: JSON.stringify({
				client_id: integration.clientId,
				client_secret: integration.clientSecret,
				code,
				redirect_uri: redirectUri,
			}),
		});
		const data = (await res.json()) as Record<string, string>;
		if (data.error) {
			const msg = encodeURIComponent(data.error_description ?? data.error);
			set.status = 302;
			set.headers.Location = `${origin}/?github=error=${msg}`;
			return;
		}
		const sessionId = await createSession(data.access_token);
		set.status = 302;
		set.headers["Set-Cookie"] = `github_session=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=315360000`;
		set.headers.Location = `${origin}/?github=connected`;
	})

	.get("/user", async ({ request, set }) => {
		const token = await getSession(request.headers.get("cookie"));
		if (!token) {
			set.status = 401;
			return fail("Not authenticated");
		}
		return ok(await fetchGitHub("/user", token));
	})

	.get("/repos", async ({ request, set }) => {
		const token = await getSession(request.headers.get("cookie"));
		if (!token) {
			set.status = 401;
			return fail("Not authenticated");
		}
		const allRepos: any[] = [];
		let page = 1;
		while (page <= 10) {
			const repos = await fetchGitHub(`/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner`, token);
			if (!Array.isArray(repos) || repos.length === 0) break;
			allRepos.push(...repos);
			page++;
		}
		return ok(
			allRepos.map((r: any) => ({
				id: r.id,
				name: r.name,
				fullName: r.full_name,
				cloneUrl: r.clone_url,
				sshUrl: r.ssh_url,
				description: r.description,
				language: r.language,
				private: r.private,
				defaultBranch: r.default_branch,
				owner: { login: r.owner.login, avatarUrl: r.owner.avatar_url },
			})),
		);
	})

	.get("/repos/:owner/:repo/hooks", async ({ request, set, params }) => {
		const token = await getSession(request.headers.get("cookie"));
		if (!token) {
			set.status = 401;
			return fail("Not authenticated");
		}
		try {
			const hooks = await fetchGitHub(`/repos/${params.owner}/${params.repo}/hooks`, token);
			return ok(
				Array.isArray(hooks)
					? hooks.map((h: any) => ({ id: h.id, url: h.config.url, active: h.active, events: h.events }))
					: [],
			);
		} catch (err) {
			const { status, message } = describeGithubError(err);
			set.status = status;
			return fail(message);
		}
	})

	.post("/repos/:owner/:repo/hook", async ({ request, set, params }) => {
		const token = await getSession(request.headers.get("cookie"));
		if (!token) {
			set.status = 401;
			return fail("Not authenticated");
		}
		const webhookUrl = `${publicUrl(request).origin}/api/github/webhook`;
		const integration = await getGithubIntegration();
		const secret = integration?.webhookSecret || "";
		if (!secret) {
			set.status = 400;
			return fail("Set a webhook secret in Settings before registering a webhook");
		}

		try {
			const hooks = await fetchGitHub(`/repos/${params.owner}/${params.repo}/hooks`, token);
			const existing = Array.isArray(hooks) ? hooks.find((h: any) => h.config?.url === webhookUrl) : null;

			if (existing) {
				return ok({ id: existing.id, created: false, url: webhookUrl });
			}

			const stale = Array.isArray(hooks)
				? hooks.filter(
						(h: any) =>
							typeof h.config?.url === "string" &&
							h.config.url.endsWith("/api/github/webhook") &&
							h.config.url !== webhookUrl,
					)
				: [];
			for (const h of stale) {
				await fetchGitHubWithBody(`/repos/${params.owner}/${params.repo}/hooks/${h.id}`, token, "DELETE").catch(
					() => {},
				);
			}

			const hook = await fetchGitHubWithBody(`/repos/${params.owner}/${params.repo}/hooks`, token, "POST", {
				name: "web",
				active: true,
				events: ["push"],
				config: {
					url: webhookUrl,
					content_type: "json",
					secret,
					insecure_ssl: "0",
				},
			});
			return ok({ id: hook.id, created: true, url: webhookUrl });
		} catch (err) {
			const { status, message } = describeGithubError(err);
			set.status = status;
			return fail(message);
		}
	})

	.delete("/repos/:owner/:repo/hook", async ({ request, set, params }) => {
		const token = await getSession(request.headers.get("cookie"));
		if (!token) {
			set.status = 401;
			return fail("Not authenticated");
		}
		const webhookUrl = `${publicUrl(request).origin}/api/github/webhook`;
		let hooks: any;
		try {
			hooks = await fetchGitHub(`/repos/${params.owner}/${params.repo}/hooks`, token);
		} catch (err) {
			const { status, message } = describeGithubError(err);
			set.status = status;
			return fail(message);
		}
		const existing = Array.isArray(hooks) ? hooks.find((h: any) => h.config?.url === webhookUrl) : null;
		if (!existing) {
			return ok({ removed: false }, "No webhook found");
		}
		try {
			await fetchGitHubWithBody(`/repos/${params.owner}/${params.repo}/hooks/${existing.id}`, token, "DELETE");
			return ok({ removed: true }, "Webhook removed");
		} catch (err) {
			const { status, message } = describeGithubError(err);
			set.status = status;
			return fail(message);
		}
	})

	.post("/disconnect", async ({ set, request }) => {
		const cookie = request.headers.get("cookie");
		const match = cookie?.match(/github_session=([^;]+)/);
		if (match) {
			await deleteGithubSession(match[1]);
		}
		set.headers["Set-Cookie"] = "github_session=; Path=/; Max-Age=0";
		return ok(null, "GitHub disconnected");
	})

	.post("/webhook", async ({ request, set }) => {
		const integration = await getGithubIntegration();
		const event = request.headers.get("x-github-event") || "";
		const delivery = request.headers.get("x-github-delivery") || "";
		console.log(`[GitWebhook] received event=${event} delivery=${delivery}`);

		if (!integration?.webhookSecret) {
			console.log("[GitWebhook] rejected: no webhook secret configured on this Dequel instance");
			set.status = 400;
			return fail("GitHub webhook not configured");
		}

		const signature = request.headers.get("x-hub-signature-256") || "";
		const rawBody = await request.text();

		const encoder = new TextEncoder();
		const key = await crypto.subtle.importKey(
			"raw",
			encoder.encode(integration.webhookSecret),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);
		const expectedSigRaw = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
		const expectedSig =
			"sha256=" +
			Array.from(new Uint8Array(expectedSigRaw))
				.map((b) => b.toString(16).padStart(2, "0"))
				.join("");

		if (signature.length !== expectedSig.length) {
			console.log(
				`[GitWebhook] rejected delivery=${delivery}: signature length mismatch (check webhook secret matches Dequel settings)`,
			);
			set.status = 401;
			return fail("Invalid signature");
		}
		if (!crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(signature))) {
			console.log(
				`[GitWebhook] rejected delivery=${delivery}: signature mismatch (check webhook secret matches Dequel settings)`,
			);
			set.status = 401;
			return fail("Invalid signature");
		}

		if (event !== "push") {
			console.log(`[GitWebhook] ignored delivery=${delivery}: unsupported event ${event}`);
			return ok({ ignored: `unsupported event: ${event}` }, "Event ignored");
		}

		let payload: any;
		try {
			payload = JSON.parse(rawBody);
		} catch {
			set.status = 400;
			return fail("Invalid JSON payload");
		}

		const repoUrl = payload?.repository?.clone_url;
		if (!repoUrl) {
			set.status = 400;
			return fail("Missing repository.clone_url in payload");
		}

		const branch = payload?.ref?.replace("refs/heads/", "") || "main";
		const commitSha = payload?.after || "";

		if (!commitSha || commitSha === "0000000000000000000000000000000000000000") {
			console.log(`[GitWebhook] ignored delivery=${delivery}: deletion event, no commit to deploy`);
			return ok({ ignored: "deletion event, no commit to deploy" }, "Event ignored");
		}

		const projects = await listProjects();
		const normalize = (u: string) =>
			u
				.replace(/\.git$/, "")
				.replace(/\/+$/, "")
				.toLowerCase();
		const matching = projects.filter((p) => p.repoUrl && normalize(p.repoUrl) === normalize(repoUrl));

		if (matching.length === 0) {
			console.log(
				`[GitWebhook] ignored delivery=${delivery}: no project found for repo ${repoUrl}. Known project repos: ${
					projects
						.map((p) => p.repoUrl)
						.filter(Boolean)
						.join(", ") || "(none)"
				}`,
			);
			return ok({ ignored: `no project found for repo: ${repoUrl}` }, "Event ignored");
		}

		const targets = matching.filter((p) => !p.repoBranch || p.repoBranch === branch);

		if (targets.length === 0) {
			console.log(
				`[GitWebhook] ignored delivery=${delivery}: branch "${branch}" does not match any project watching ${repoUrl} (branches: ${matching.map((p) => p.repoBranch ?? "any").join(", ")})`,
			);
			return ok({ ignored: `branch "${branch}" does not match any watching project's branch` }, "Event ignored");
		}

		const changedFiles = extractGithubChangedFiles(payload);
		const deploymentIds: string[] = [];
		const skipped: { projectId: string; name: string; reason: string }[] = [];
		for (const project of targets) {
			const watchPaths = project.watchPaths ?? [];
			if (changedFiles && watchPaths.length > 0 && !matchesWatchPaths(changedFiles, watchPaths)) {
				skipped.push({ projectId: project.id, name: project.name, reason: WATCH_PATHS_SKIP_REASON });
				console.log(
					`[GitWebhook] skipped delivery=${delivery} project=${project.name}: ${WATCH_PATHS_SKIP_REASON} (watches: ${watchPaths.join(", ")})`,
				);
				continue;
			}
			const dep = await createDeployment({
				projectId: project.id,
				serverId: project.serverId,
				sourceType: "git",
				sourceRef: repoUrl,
				branch,
				commitSha,
			});
			orchestrator.enqueue(dep.id);
			deploymentIds.push(dep.id);
			console.log(
				`[GitWebhook] Auto-deploy triggered for ${project.name} (${branch}) — commit ${commitSha.slice(0, 7)}`,
			);
		}

		const message =
			deploymentIds.length > 0 && skipped.length > 0
				? "Deployments triggered; some projects skipped"
				: deploymentIds.length === 0 && skipped.length > 0
					? "Skipped: no watched paths changed"
					: "Deployments triggered";
		return ok({ deploymentIds, skipped }, message);
	});
