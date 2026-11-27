import { jsonb, pgTable, text, timestamp, uniqueIndex, boolean } from "drizzle-orm/pg-core";
import type { OidcConfig } from "../../types";

export const oauthProviders = pgTable(
	"oauth_providers",
	{
		id: text().primaryKey(),
		type: text().notNull(),
		name: text().notNull(),
		clientId: text("client_id").notNull(),
		clientSecretEncrypted: text("client_secret_encrypted").notNull(),
		clientSecretIv: text("client_secret_iv").notNull(),
		clientSecretTag: text("client_secret_tag").notNull(),
		oidcConfig: jsonb("oidc_config").$type<OidcConfig | null>(),
		enabled: boolean().notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [uniqueIndex("idx_oauth_providers_type_name").on(table.type, table.name)],
);
