import { boolean, foreignKey, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { environments } from "./environments";
import { projects } from "./projects";

export const domains = pgTable(
	"domains",
	{
		id: text().primaryKey(),
		projectId: text("project_id").notNull(),
		domain: text().notNull(),
		type: text().notNull().default("custom"),
		validationStatus: text("validation_status").notNull().default("pending"),
		sslStatus: text("ssl_status").notNull().default("pending"),
		targetService: text("target_service"),
		targetPort: integer("target_port"),
		cloudflareProxied: boolean("cloudflare_proxied").notNull().default(false),
		tlsMode: text("tls_mode").notNull().default("auto"),
		certificate: text("certificate"),
		certificateKeyEncrypted: text("certificate_key_encrypted"),
		certificateKeyIv: text("certificate_key_iv"),
		certificateKeyTag: text("certificate_key_tag"),
		basicAuthUser: text("basic_auth_user"),
		basicAuthPasswordEncrypted: text("basic_auth_password_encrypted"),
		basicAuthPasswordIv: text("basic_auth_password_iv"),
		basicAuthPasswordTag: text("basic_auth_password_tag"),
		httpsRedirect: boolean("https_redirect").notNull().default(true),
		gzip: boolean("gzip").notNull().default(true),
		noindex: boolean("noindex").notNull().default(false),
		wwwRedirect: boolean("www_redirect").notNull().default(false),
		pathPrefix: text("path_prefix"),
		stripPrefix: boolean("strip_prefix").notNull().default(false),
		rawSnippet: text("raw_snippet"),
		environmentId: text("environment_id"),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		foreignKey({ columns: [table.projectId], foreignColumns: [projects.id], onDelete: "cascade" }),
		foreignKey({ columns: [table.environmentId], foreignColumns: [environments.id], onDelete: "cascade" }),
	],
);

export const routes = pgTable(
	"routes",
	{
		id: text().primaryKey(),
		serverId: text("server_id"),
		deploymentId: text("deployment_id"),
		projectId: text("project_id"),
		hostname: text().notNull(),
		routeFile: text("route_file").notNull(),
		port: integer().notNull(),
		targetContainers: jsonb("target_containers").notNull(),
		upstreamHost: text("upstream_host"),
		status: text().notNull().default("pending"),
		lastError: text("last_error"),
		confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [uniqueIndex("idx_routes_hostname_server").on(table.hostname, table.serverId)],
);
