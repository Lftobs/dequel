import { Elysia } from "elysia";
import { getProjectById } from "../../db/repo";
import { guardProjectAccess } from "../../utils/access";
import { buildProjectRequestHostRegex, caddyRequestLogSelector } from "../../utils/loki";
import { fail, ok } from "../response";

export const projectLogRoutes = new Elysia()
	.get("/projects/:id/request-logs", async ({ params: { id }, request, query: queryParams, set }) => {
		const guard = await guardProjectAccess(request, id, "read");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const project = await getProjectById(id);
		if (!project) {
			set.status = 404;
			return fail("Project not found");
		}
		const hostRegex = await buildProjectRequestHostRegex(id);
		const queryStr = caddyRequestLogSelector(hostRegex);

		const startParam = (queryParams as any)?.start;
		const endParam = (queryParams as any)?.end;

		let startNs = "";
		if (startParam) {
			startNs = `${Number(startParam) * 1000000}`;
		} else {
			startNs = `${(Date.now() - 7 * 24 * 60 * 60 * 1000) * 1000000}`;
		}

		let endNs = "";
		if (endParam) {
			endNs = `${Number(endParam) * 1000000}`;
		} else {
			endNs = `${Date.now() * 1000000}`;
		}

		let url = `http://loki:3100/loki/api/v1/query_range?query=${encodeURIComponent(queryStr)}&limit=1000`;
		if (startNs) url += `&start=${startNs}`;
		if (endNs) url += `&end=${endNs}`;

		try {
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), 5000);
			const response = await fetch(url, { signal: controller.signal });
			clearTimeout(timeout);
			if (!response.ok) {
				return ok([]);
			}
			const data = (await response.json()) as any;
			if (data.status !== "success" || !data.data?.result) {
				return ok([]);
			}

			const logs: any[] = [];
			for (const streamObj of data.data.result) {
				for (const [ts, val] of streamObj.values) {
					try {
						const sequence = Number(ts);
						logs.push({
							id: `req-${ts}`,
							sequence,
							stage: "system" as const,
							message: val,
							createdAt: new Date(Number(ts) / 1000000).toISOString(),
						});
					} catch {}
				}
			}

			logs.sort((a, b) => b.sequence - a.sequence);
			return ok(logs);
		} catch (e) {
			console.error("Failed to fetch request logs from Loki:", e);
			return ok([]);
		}
	})
	.get("/projects/:id/metrics/requests", async ({ params: { id }, request, set }) => {
		const guard = await guardProjectAccess(request, id, "read");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const project = await getProjectById(id);
		if (!project) {
			set.status = 404;
			return fail("Project not found");
		}
		const hostRegex = await buildProjectRequestHostRegex(id);

		const query = `sum(count_over_time(${caddyRequestLogSelector(hostRegex)} [5m]))`;

		const end = Math.floor(Date.now() / 1000);
		const start = end - 6 * 60 * 60;
		const step = "60s";

		try {
			const response = await fetch(
				`http://loki:3100/loki/api/v1/query_range?query=${encodeURIComponent(query)}&start=${start}&end=${end}&step=${step}`,
			);
			const data = (await response.json()) as any;
			if (data.status === "success" && data.data?.result?.[0]?.values) {
				return ok({
					status: "success",
					data: {
						resultType: "matrix",
						result: [
							{
								metric: {},
								values: data.data.result[0].values,
							},
						],
					},
				});
			}
			return ok({ status: "success", data: { resultType: "matrix", result: [] } });
		} catch (e) {
			console.error("Loki query failed", e);
			return ok({ status: "success", data: { resultType: "matrix", result: [] } });
		}
	})
	.get("/projects/:id/request-logs/stream", async ({ params: { id }, request, set }) => {
		const guard = await guardProjectAccess(request, id, "read");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const project = await getProjectById(id);
		if (!project) {
			set.status = 404;
			return fail("Project not found");
		}
		const encoder = new TextEncoder();
		const hostRegex = await buildProjectRequestHostRegex(id);
		const query = caddyRequestLogSelector(hostRegex);

		let ws: WebSocket | null = null;
		let closed = false;
		let heartbeat: ReturnType<typeof setInterval> | null = null;

		const stop = () => {
			if (closed) return;
			closed = true;
			if (heartbeat) clearInterval(heartbeat);
			if (ws) {
				try {
					ws.close();
				} catch {}
			}
		};

		request.signal.addEventListener("abort", stop, { once: true });

		const stream = new ReadableStream({
			async start(controller) {
				const send = (eventName: string, payload: unknown) => {
					if (closed) return;
					controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`));
				};

				send("ready", { projectId: id });

				heartbeat = setInterval(() => {
					send("heartbeat", { at: new Date().toISOString() });
				}, 15000);

				const startNs = BigInt(Date.now() - 5000) * 1000000n;
				const url = `ws://loki:3100/loki/api/v1/tail?query=${encodeURIComponent(query)}&start=${startNs.toString()}`;

				try {
					ws = new WebSocket(url);

					ws.onmessage = (event) => {
						if (closed) return;
						try {
							const dataStr = typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data as any);
							const data = JSON.parse(dataStr) as any;
							if (data.streams) {
								const newLogs: any[] = [];
								for (const streamObj of data.streams) {
									for (const [ts, val] of streamObj.values) {
										const tsBig = BigInt(ts);
										newLogs.push({
											id: `req-${ts}`,
											sequence: Number(ts),
											stage: "system" as const,
											message: val,
											createdAt: new Date(Number(tsBig / 1000000n)).toISOString(),
										});
									}
								}
								newLogs.sort((a, b) => a.sequence - b.sequence);
								for (const log of newLogs) {
									send("log", log);
								}
							}
						} catch (e) {
							console.error("Loki WS parse error:", e);
						}
					};

					ws.onerror = (err) => {
						console.error("Loki WS error:", err);
					};

					ws.onclose = () => {
						if (!closed) {
							stop();
							try {
								controller.close();
							} catch {}
						}
					};
				} catch (e) {
					console.error("Failed to establish Loki WebSocket connection:", e);
					stop();
					try {
						controller.close();
					} catch {}
				}
			},
			cancel: stop,
		});

		set.headers["content-type"] = "text/event-stream";
		return new Response(stream, {
			headers: {
				"Content-Type": "text/event-stream",
				"Cache-Control": "no-cache, no-transform",
				Connection: "keep-alive",
				"X-Accel-Buffering": "no",
			},
		});
	});
