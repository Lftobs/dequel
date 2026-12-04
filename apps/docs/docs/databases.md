---
title: Managed Databases
category: Cluster Storage & Data
description: Provision PostgreSQL and MySQL engine instances securely connected to your application's private network.
slug: databases
---

Dequel provides fully-managed SQL database engines. Databases run as independent services on dedicated cluster nodes, complete with internal DNS endpoints, health tracking, and isolated storage mounts.

## Supported Engines & Versions

Configure database versions through the provisioning dialog:

- **PostgreSQL:** Supports `16-alpine` (Recommended), `15-alpine`, `14-alpine`, and `13-alpine`.
- **MySQL:** Supports `8.0` (Recommended), `8.4`, and `5.7`.
- **MariaDB:** Drop-in MySQL replacement. Supports `11.4` (Recommended), `11.8`, `12.3`, and `13.1`.
- **Redis:** In-memory key-value store. Supports `7.4` (Recommended), `6.2`, `7.2`, and `8.x`.
- **Dragonfly:** Redis-compatible datastore built for high-throughput workloads. Supports `latest` (Recommended) and pinned `1.27.1`.
- **KeyDB:** Multithreaded Redis fork. Supports `6.3.4` (Recommended), `6.3.3`, and `6.2.2`.
- **MongoDB:** Supports `6.0`, `7.0`, and `8.0` (Recommended).
- **ClickHouse:** Column-oriented analytics database. Supports `24.8` (Recommended), `25.8`, `26.3`, and `latest`.

Engine notes:

- **MariaDB** uses the official `mariadb` image. Backups run `mariadb-dump` and restore through the `mariadb` client.
- **Dragonfly** runs with plain RDB snapshots enabled (`--df_snapshot_format=false`), which is what makes backup restore and dump import work. Restores replace the dataset by swapping the RDB file and restarting the container.
- **KeyDB** restores work the same way. Its RDB format is the Redis 6 fork's, so an RDB produced by Redis 8 cannot be imported into KeyDB.
- **ClickHouse** connects on the native port 9000; the console runs `clickhouse-client`. Backups emit SQL text (`SHOW CREATE TABLE` plus `INSERT` batches) and restore executes it with `--multiquery`.

## Capacity Planning

Specify the boundary compute resource allocation during database provisioning:

- **CPU:** Fraction of host processor power allocated (e.g. `0.5 cores`).
- **Memory:** Boundary RAM buffer allocated to database engines (e.g. `512MB`).

## Connection Secrets

Once provisioned, Dequel generates a private DNS connection string:

<div class="rounded-xl border border-border bg-[#070709] p-4 font-mono text-[11px] text-zinc-400 break-all select-none">
  postgresql://postgres:random-password@db-my-web-app.dequel.local:5432/postgres
</div>

To inject this secret into your container runtime, navigate to **Environment Variables** and add:

<div class="rounded-xl border border-border bg-[#070709] p-4 font-mono text-[11px] text-zinc-300">
  DATABASE_URL=postgresql://postgres:random-password@db-my-web-app.dequel.local:5432/postgres
</div>

## Remote Access via the Gateway

When **Public Access** is enabled, Dequel issues an external connection string that travels through the shared HTTPS port (443). The gateway reads the hostname from the TLS handshake and forwards the raw bytes to the database, so only ports 22, 80, and 443 ever need to be open — no per-database firewall rules, no random high ports.

### How exposing works for PostgreSQL, MongoDB, Redis, Dragonfly, and KeyDB

PostgreSQL, MongoDB, Redis, Dragonfly, and KeyDB all expose through the gateway the same way. To expose one of them:

1. Open the database in the dashboard and turn on **Public Access**.
2. Dequel writes a gateway route for `db-<id>.<your-domain>` and Caddy automatically provisions a Let's Encrypt certificate for that hostname. This takes seconds and renews on its own.
3. Connect from any machine with the external string Dequel hands out. Your client opens TLS to port 443 and announces the hostname; the gateway checks the database status, the Public Access toggle, and the optional IP allowlist, then forwards raw bytes to the database — including databases that run on a remote server in your cluster.

Setup requirements:

- Set `CADDY_BASE_DOMAIN` to your domain (for example `dequel.example.com`).
- Point a wildcard DNS record (`*.dequel.example.com`) at the server's IP address.
- Connect with TLS. The gateway routes by the hostname announced in the TLS handshake, so plaintext clients cannot be routed through it.

Exposed databases receive strings that require TLS:

<div class="rounded-xl border border-border bg-[#070709] p-4 font-mono text-[11px] text-zinc-400 break-all select-none">
  postgresql://user:password@db-1a2b3c4d.dequel.example.com:443/dbname?sslmode=require
</div>

<div class="rounded-xl border border-border bg-[#070709] p-4 font-mono text-[11px] text-zinc-400 break-all select-none">
  mongodb://user:password@db-1a2b3c4d.dequel.example.com:443/dbname?authSource=admin&tls=true
</div>

<div class="rounded-xl border border-border bg-[#070709] p-4 font-mono text-[11px] text-zinc-400 break-all select-none">
  rediss://:password@db-1a2b3c4d.dequel.example.com:443
</div>

If **Public Access** is disabled, no external endpoint is issued — the database only receives its internal cluster string.

### MySQL, MariaDB, and ClickHouse — direct port instead

MySQL, MariaDB, and ClickHouse are the exceptions. The MySQL and MariaDB wire protocols send a server greeting before the client says anything, so there is no client-announced hostname for the gateway to route on. ClickHouse's native protocol behaves the same way. Exposed databases on these engines keep the direct port path: Dequel publishes a random port on the database's own server, and the credentials panel shows the endpoint (`<server-ip>:<random-port>`) along with a warning while the port is still blocked. Open that port in your server's firewall or security group, or use the dashboard console instead.

Notes:

- The gateway terminates TLS with a Let's Encrypt certificate for the database
  hostname. Caddy issues the certificate within seconds of enabling Public
  Access and renews it automatically, so the strings above verify out of the
  box. Right after you enable Public Access, or on a `localhost` setup with no
  base domain, the gateway falls back to a self-signed certificate that clients
  cannot verify. We recommend waiting for the real certificate and connecting
  with verification on. If you must connect during that gap, disable
  verification only as a temporary measure, and turn it back on once the real
  certificate is in place.

> **Warning:** A connection with certificate verification disabled is open to
> interception. Treat it as unencrypted until the real certificate is issued.

  - MongoDB: the string carries `tlsAllowInvalidCertificates=true`.
  - PostgreSQL: set `ssl: { rejectUnauthorized: false }` in client code. For
    Node-only tooling you can append `&uselibpqcompat=true`; psql rejects that
    flag.
  - Redis: clients verify certificates by default, so set
    `rejectUnauthorized: false` in your client configuration.
- PostgreSQL clients work either way: classic clients send a plaintext
  `SSLRequest` first (the gateway answers it locally), and direct-TLS clients
  (`sslmode=direct`) announce the hostname immediately.
- Every new connection is checked against the database status, the Public Access toggle, and the optional IP allowlist before any bytes are forwarded.

## Importing an existing dump

Backups and restore work with dumps Dequel created. To move data from somewhere else — a previous host, an external CI export, or a hand-written SQL script — open the database and use the **Import** tab. Three sources are supported:

1. **Upload a file.** Drop or choose a dump file: SQL text, a PostgreSQL custom-format dump (`pg_dump -Fc`), a `mongodump` archive (plain or gzip), or an RDB file for Redis, Dragonfly, and KeyDB.
2. **Fetch from a URL.** Give an `http(s)` URL to the dump. Dequel downloads it on the spot; only public hosts are allowed, and redirects are re-checked against the same rule.
3. **Paste a dump.** Paste SQL or a script directly into the panel for small dumps and seed data.

The dump streams straight into the engine's own restore client (`psql`, `pg_restore`, `mysql`, `mariadb`, `mongorestore`, `redis-cli`, or `clickhouse-client`), and every import is recorded in the import history on the same tab with its status, size, and any error.

Behavior to expect:

- **Imports replace existing data.** PostgreSQL is dropped and recreated before the dump runs; MongoDB runs with `--drop`; the Redis family swaps the RDB file and restarts the container, so the restored dataset is exactly the dump's content.
- **gzip uploads are decompressed automatically** (except MongoDB archives, which are passed to `mongorestore` with `--gzip`).
- **PostgreSQL dumps are auto-detected:** custom-format files go through `pg_restore`, plain SQL through `psql`.
- **For the Redis family, text is also accepted:** anything that does not start with the RDB magic is treated as command input and replayed through the engine's CLI.
- **Size limit:** uploads and fetched dumps are capped at 512 MB.
- **Placement:** imports run on the node that owns the database. Agent-mode nodes do not support imports; the panel refuses with a clear error. SSH nodes stream through the same transport used for backups.

