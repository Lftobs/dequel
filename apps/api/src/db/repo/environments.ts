import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { CreateEnvironmentInput, Environment, EnvironmentWithCounts } from "../../types";
import { getDb } from "../db-provider";
import { deployments, environments, projects } from "../schema";
import { getRowsAffected, now } from "./helpers";

export const PRODUCTION_ENVIRONMENT_SLUG = "production";
export const ENVIRONMENT_SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

export class EnvironmentValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "EnvironmentValidationError";
	}
}

export class ProductionEnvironmentError extends Error {
	constructor(message = "The production environment cannot be deleted") {
		super(message);
		this.name = "ProductionEnvironmentError";
	}
}

const mapEnvironment = (row: typeof environments.$inferSelect): Environment => ({
	id: row.id,
	projectId: row.projectId,
	name: row.name,
	slug: row.slug,
	branch: row.branch ?? null,
	createdAt: row.createdAt.toISOString(),
	updatedAt: row.updatedAt.toISOString(),
});

const deriveSlug = (name: string): string => {
	return name
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 63);
};

const resolveSlug = (name: string, slug?: string): string => {
	const candidate = (slug?.trim() ? slug.trim() : deriveSlug(name)).toLowerCase();
	if (!ENVIRONMENT_SLUG_PATTERN.test(candidate)) {
		throw new EnvironmentValidationError("slug must match [a-z0-9][a-z0-9._-]*");
	}
	return candidate;
};

export const getEnvironmentById = async (id: string): Promise<Environment | null> => {
	const db = await getDb();
	const [row] = await db.select().from(environments).where(eq(environments.id, id)).execute();
	return row ? mapEnvironment(row) : null;
};

export const listEnvironmentsByProject = async (projectId: string): Promise<EnvironmentWithCounts[]> => {
	const db = await getDb();
	const rows = await db
		.select({
			id: environments.id,
			projectId: environments.projectId,
			name: environments.name,
			slug: environments.slug,
			branch: environments.branch,
			createdAt: environments.createdAt,
			updatedAt: environments.updatedAt,
			deploymentCount: sql<number>`count(${deployments.id})::int`,
		})
		.from(environments)
		.leftJoin(deployments, eq(deployments.environmentId, environments.id))
		.where(eq(environments.projectId, projectId))
		.groupBy(environments.id)
		.orderBy(asc(environments.createdAt))
		.execute();
	return rows.map((row) => ({ ...mapEnvironment(row), deploymentCount: Number(row.deploymentCount) }));
};

export const createEnvironment = async (projectId: string, input: CreateEnvironmentInput): Promise<Environment> => {
	const name = input.name?.trim();
	if (!name) throw new EnvironmentValidationError("name is required");
	if (input.slug?.trim() && input.slug.trim() !== input.slug.trim().toLowerCase()) {
		throw new EnvironmentValidationError("slug must be lowercase");
	}
	const slug = resolveSlug(name, input.slug);
	if (slug === PRODUCTION_ENVIRONMENT_SLUG) {
		throw new EnvironmentValidationError("the production slug is reserved for the default environment");
	}
	const db = await getDb();
	const [project] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).execute();
	if (!project) throw new EnvironmentValidationError("Project not found");
	const [existing] = await db
		.select({ id: environments.id })
		.from(environments)
		.where(and(eq(environments.projectId, projectId), eq(environments.slug, slug)))
		.execute();
	if (existing) throw new EnvironmentValidationError(`Environment slug "${slug}" already exists for this project`);
	const id = randomUUID();
	const timestamp = now();
	await db
		.insert(environments)
		.values({ id, projectId, name, slug, branch: input.branch ?? null, createdAt: timestamp, updatedAt: timestamp })
		.execute();
	const [row] = await db.select().from(environments).where(eq(environments.id, id)).execute();
	return mapEnvironment(row);
};

export const updateEnvironment = async (
	id: string,
	patch: { name?: string; branch?: string | null },
): Promise<Environment | null> => {
	if (!(await getEnvironmentById(id))) return null;
	const updates: Record<string, unknown> = { updatedAt: now() };
	if (patch.name !== undefined) {
		const name = patch.name?.trim();
		if (!name) throw new EnvironmentValidationError("name cannot be empty");
		updates.name = name;
	}
	if (patch.branch !== undefined) updates.branch = patch.branch || null;
	const db = await getDb();
	await db.update(environments).set(updates).where(eq(environments.id, id)).execute();
	return getEnvironmentById(id);
};

export const deleteEnvironment = async (id: string): Promise<boolean> => {
	const db = await getDb();
	const [row] = await db
		.select({ slug: environments.slug })
		.from(environments)
		.where(eq(environments.id, id))
		.execute();
	if (!row) return false;
	if (row.slug === PRODUCTION_ENVIRONMENT_SLUG) throw new ProductionEnvironmentError();
	return getRowsAffected(await db.delete(environments).where(eq(environments.id, id)).execute()) > 0;
};

export const getOrCreateProductionEnvironment = async (projectId: string): Promise<Environment> => {
	const db = await getDb();
	const [existing] = await db
		.select()
		.from(environments)
		.where(and(eq(environments.projectId, projectId), eq(environments.slug, PRODUCTION_ENVIRONMENT_SLUG)))
		.execute();
	if (existing) return mapEnvironment(existing);
	const timestamp = now();
	await db
		.insert(environments)
		.values({
			id: randomUUID(),
			projectId,
			name: "Production",
			slug: PRODUCTION_ENVIRONMENT_SLUG,
			branch: null,
			createdAt: timestamp,
			updatedAt: timestamp,
		})
		.onConflictDoNothing()
		.execute();
	const [row] = await db
		.select()
		.from(environments)
		.where(and(eq(environments.projectId, projectId), eq(environments.slug, PRODUCTION_ENVIRONMENT_SLUG)))
		.execute();
	if (!row) throw new Error("Failed to resolve production environment");
	return mapEnvironment(row);
};

export const resolveEnvironmentIdForSlug = async (projectId: string, slug: string): Promise<string> => {
	const normalized = slug.trim().toLowerCase();
	if (normalized) {
		const db = await getDb();
		const [row] = await db
			.select({ id: environments.id })
			.from(environments)
			.where(and(eq(environments.projectId, projectId), eq(environments.slug, normalized)))
			.execute();
		if (row) return row.id;
	}
	const production = await getOrCreateProductionEnvironment(projectId);
	return production.id;
};

export const resolveDeploymentEnvironmentId = async (
	projectId: string | null | undefined,
	environmentId: string | null | undefined,
): Promise<string | null> => {
	if (environmentId) return environmentId;
	if (!projectId) return null;
	const production = await getOrCreateProductionEnvironment(projectId);
	return production.id;
};

export const resolveRequestedEnvironmentId = async (input: {
	projectId?: string | null;
	environmentId?: string | null;
	environment?: string | null;
}): Promise<string | null> => {
	const environmentId = input.environmentId?.trim();
	if (environmentId) {
		const env = await getEnvironmentById(environmentId);
		if (!env) throw new EnvironmentValidationError("Environment not found");
		if (input.projectId && env.projectId !== input.projectId) {
			throw new EnvironmentValidationError("Environment does not belong to this project");
		}
		return env.id;
	}
	if (!input.projectId) return null;
	const slug = input.environment?.trim().toLowerCase();
	return resolveEnvironmentIdForSlug(input.projectId, slug ?? "");
};
