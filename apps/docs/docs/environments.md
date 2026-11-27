---
title: Environments
category: Projects
description: Isolate production, staging, and experimental deploys within one project.
slug: environments
---

Every project owns at least one **environment**. An environment is a lane for
deployments: it carries its own env vars, its own domains, and an optional
branch override. Production is created with the project and cannot be deleted.

The hierarchy is **project → environment → resources**. The project keeps
source and build configuration, so a new environment does not mean re-entering
a repo URL or a build method.

## The environment switcher

Open a project and pick a lane from the environment bar above the tabs. The
selection is stored in the URL (`?env=staging`), so links stay shareable. The
Deployments, Env Vars, and Domains tabs all scope to the selected
environment; env vars created while a lane is selected belong to that lane.

## Creating an environment

Use the **New Environment** action in the switcher. Name it, and optionally
give it a branch override — deploys in that environment then default to that
branch instead of the project's default, and you can still change the branch
per deploy.

The slug is derived from the name, lowercased (`Staging Review` becomes
`staging-review`), and must be unique per project.

## Deploying to an environment

Manual deploys from the project page carry the selected environment. Other
entry points accept the environment explicitly:

```bash
# Deploy webhook (from any CI)
curl -X POST "https://dequel.example.com/api/webhooks/deploy/<token>" \
  -H 'Content-Type: application/json' \
  -d '{"environment": "staging"}'

# Or by environment id
curl -X POST "https://dequel.example.com/api/webhooks/deploy/<token>" \
  -H 'Content-Type: application/json' \
  -d '{"environmentId": "b3f1..."}'
```

The API accepts either `environmentId` (the id) or `environment` (the slug);
the id wins when both are present. Omitting both deploys to the project's
production environment. The same parameters work on the deploy endpoint, the
tag deploy endpoint, Compose deploys, and template deploys.

## Deleting an environment

Deleting a non-production environment deletes its deployments, env vars, and
domains. Production is protected and the API refuses to delete it. This is the
shape preview deployments will build on: a preview is an environment you tear
down when the pull request closes.

## Multi-server

Environments are control-plane data. Builds, probes, and file operations
still run on the project's target server through its transport (`local`,
`ssh`, or agent), and failover preserves the deployment's environment.

## Next steps

- Read [Deployments](/docs/deployments) for the deploy pipeline itself.
- Read [Env Vars](/docs/env-vars) for scoping variables per environment.
- Read [Automation](/docs/automation) for webhooks and tag deploys.
