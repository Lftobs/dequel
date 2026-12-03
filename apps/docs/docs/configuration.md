---
title: Project Configuration
category: Projects
description: Build settings, ports, and resource limits for your project.
slug: configuration
---

Each project carries its build and runtime configuration. You set most of
it in the creation wizard and can change it later on the project's
**Settings** tab (`PATCH /projects/:id`).

## Build settings

**Build strategy** is `railpack` (automatic single-service build),
`dockerfile` (your repository's Dockerfile), or `compose`
(multi-container from your repo-root `docker-compose.yml`). Railpack
auto-detects the framework and proposes install, build, and start
commands plus the output directory and port — every field stays
editable for frameworks it guesses wrong. See
[Build Methods](/docs/build-methods) for the Dockerfile and prebuilt
image paths, and [Health Checks](/docs/health-checks) for the runtime
settings on the Deploy & Runtime section.

Useful fields:

- **Root directory** — build a subdirectory of the repo (monorepos).
- **Port** — the port your app listens on inside the container. Railpack
  usually detects this; override it when it does not.
- **Output directory** — for static sites, the folder served after build.
- **Project type** — `web` (long-running server) or `static` (built
  assets served directly).
- **Compose service mapping** — for Compose builds, one row per
  internet-facing service: service name, port, and subdomain. The first
  row is the entry service on the project's main domain; the rest get
  `<subdomain>.<your-app-domain>`. Each row accepts service environment
  variables (up to 50 per service, key pattern
  `[A-Za-z_][A-Za-z0-9_]*`). A service variable wins over a project-wide
  variable of the same name for that service only.
- **Compose mode** — `managed` (default) or `raw`. Managed deploys map
  ports, inject env vars, and generate domains. Raw deploys the compose
  file verbatim as the stack the file names, with no port mapping, no
  env injection, and no domain routing. Dequel still records status and
  logs, and stop and cleanup work as usual.
- **External networks** — up to 5 existing Docker network names to
  attach the stack to (name pattern `[a-zA-Z0-9_.-]+`, 64 characters
  max). Before the deploy, Dequel checks each network on the deployment
  node and fails with the node name when one is missing. In raw mode the
  compose file must also declare every configured network under
  `networks:` with `external: true`.

## Ports and routing

Your app must listen on the configured port on all interfaces
(`0.0.0.0`). A typical Node entrypoint reads it from the environment:

```js
const PORT = process.env.PORT || 3000;
app.listen(PORT, "0.0.0.0");
```

Caddy reverse-proxies the project domain to that port. If the app binds
`localhost` only or a different port, the route returns `502 Bad
Gateway` — check the [route files](/docs/agent-caddy-routes) and the
container's runtime logs.

## Resource limits

On the **Scaling** tab, the resource card sets per-container bounds:

- **CPU limit (cores)** — for example `1.0` for one full core.
- **Memory limit (MB)** — for example `512`. A container that exceeds it
  is killed with an OOM error and restarted.

Autoscaling requires a CPU limit to be set, since the engine scales on
CPU utilization. See [Scaling](/docs/scaling).

## Next steps

- Read [Deployments](/docs/deployments) for the deploy lifecycle.
- Read [Environment Variables](/docs/env-vars) for config injection.
