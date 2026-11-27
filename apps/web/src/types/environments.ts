export type EnvVarScope = "runtime" | "build" | "both";

export interface Environment {
	id: string;
	projectId: string;
	name: string;
	slug: string;
	branch: string | null;
	deploymentCount?: number;
	createdAt: string;
	updatedAt: string;
}

export interface EnvironmentVariable {
	id: string;
	projectId: string;
	key: string;
	value: string | null;
	environment: string;
	environmentId: string;
	scope: EnvVarScope;
	createdAt: string;
	updatedAt: string;
}
