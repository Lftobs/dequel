import { sql } from "drizzle-orm";
import { foreignKey, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const users = pgTable(
	"users",
	{
		id: text().primaryKey(),
		username: text().notNull(),
		displayName: text("display_name"),
		email: text(),
		passwordHash: text("password_hash"),
		authProvider: text("auth_provider").notNull().default("pam"),
		instanceRole: text("instance_role").notNull().default("member"),
		disabledAt: timestamp("disabled_at", { withTimezone: true }),
		oauthProvider: text("oauth_provider"),
		oauthSubject: text("oauth_subject"),
		totpSecretEncrypted: text("totp_secret_encrypted"),
		totpSecretIv: text("totp_secret_iv"),
		totpSecretTag: text("totp_secret_tag"),
		totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
		recoveryCodes: jsonb("recovery_codes").$type<string[]>().notNull().default([]),
		totpLastUsedStep: integer("totp_last_used_step"),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		uniqueIndex("idx_users_username_lower").on(sql`lower(${table.username})`),
		uniqueIndex("idx_users_oauth_link")
			.on(table.oauthProvider, table.oauthSubject)
			.where(sql`${table.oauthProvider} IS NOT NULL AND ${table.oauthSubject} IS NOT NULL`),
	],
);

export const teams = pgTable(
	"teams",
	{
		id: text().primaryKey(),
		name: text().notNull(),
		slug: text().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [uniqueIndex("idx_teams_slug").on(table.slug)],
);

export const teamMembers = pgTable(
	"team_members",
	{
		id: text().primaryKey(),
		teamId: text("team_id").notNull(),
		userId: text("user_id").notNull(),
		role: text().notNull().default("member"),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		foreignKey({ columns: [table.teamId], foreignColumns: [teams.id], onDelete: "cascade" }),
		foreignKey({ columns: [table.userId], foreignColumns: [users.id], onDelete: "cascade" }),
		uniqueIndex("idx_team_members_team_user").on(table.teamId, table.userId),
	],
);

export const teamInvitations = pgTable(
	"team_invitations",
	{
		id: text().primaryKey(),
		teamId: text("team_id").notNull(),
		email: text().notNull(),
		role: text().notNull().default("member"),
		tokenHash: text("token_hash").notNull(),
		invitedBy: text("invited_by").notNull(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		acceptedAt: timestamp("accepted_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		foreignKey({ columns: [table.teamId], foreignColumns: [teams.id], onDelete: "cascade" }),
		foreignKey({ columns: [table.invitedBy], foreignColumns: [users.id], onDelete: "cascade" }),
		uniqueIndex("idx_team_invitations_token_hash").on(table.tokenHash),
	],
);

export const resourceAccess = pgTable(
	"resource_access",
	{
		id: text().primaryKey(),
		resourceType: text("resource_type").notNull(),
		resourceId: text("resource_id").notNull(),
		userId: text("user_id").notNull(),
		role: text().notNull().default("viewer"),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		foreignKey({ columns: [table.userId], foreignColumns: [users.id], onDelete: "cascade" }),
		uniqueIndex("idx_resource_access_unique").on(table.resourceType, table.resourceId, table.userId),
	],
);
