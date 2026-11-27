import { type AccessCapabilities, resolveAccess } from "../db/repo/resource-access";
import type { User } from "../types";

export type ResourceCapability = "read" | "develop" | "admin";

export interface AccessDenial {
	status: number;
	message: string;
}

export const sessionUser = (request: Request): User | null => ((request as any).dequelUser as User | undefined) ?? null;

export const isInstanceAdmin = (user: Pick<User, "instanceRole">): boolean =>
	user.instanceRole === "owner" || user.instanceRole === "admin";

export type GuardedUser = User | AccessDenial;

export const requireSessionUser = (request: Request): GuardedUser => {
	const user = sessionUser(request);
	if (!user) return { status: 401, message: "Authentication required" };
	return user;
};

export const requireInstanceAdminUser = (request: Request): GuardedUser => {
	const user = requireSessionUser(request);
	if ("status" in user) return user;
	if (!isInstanceAdmin(user)) return { status: 403, message: "Instance admin access is required" };
	return user;
};

const capabilityFlag = (access: AccessCapabilities, capability: ResourceCapability): boolean => {
	if (capability === "read") return access.canRead;
	if (capability === "develop") return access.canMutate;
	return access.canManageGrants;
};

const denialMessage = (capability: ResourceCapability): string => {
	if (capability === "admin") return "Admin access is required";
	return "Developer access is required";
};

export const guardProjectAccess = async (
	request: Request,
	projectId: string | null | undefined,
	capability: ResourceCapability,
	notFoundMessage = "Project not found",
): Promise<AccessDenial | null> => {
	const user = sessionUser(request);
	if (!user || isInstanceAdmin(user)) return null;
	if (!projectId) return { status: 403, message: "A project is required for this action" };
	const access = await resolveAccess(user.id, "project", projectId);
	if (!access.canRead) return { status: 404, message: notFoundMessage };
	if (!capabilityFlag(access, capability)) return { status: 403, message: denialMessage(capability) };
	return null;
};

export const guardEnvironmentAccess = async (
	request: Request,
	environmentId: string | null | undefined,
	capability: ResourceCapability,
	notFoundMessage = "Environment not found",
): Promise<AccessDenial | null> => {
	const user = sessionUser(request);
	if (!user || isInstanceAdmin(user)) return null;
	if (!environmentId) return { status: 404, message: notFoundMessage };
	const access = await resolveAccess(user.id, "environment", environmentId);
	if (!access.canRead) return { status: 404, message: notFoundMessage };
	if (!capabilityFlag(access, capability)) return { status: 403, message: denialMessage(capability) };
	return null;
};
