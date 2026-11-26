export interface Environment {
	id: string;
	projectId: string;
	name: string;
	slug: string;
	branch: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface EnvironmentWithCounts extends Environment {
	deploymentCount: number;
}

export interface CreateEnvironmentInput {
	name: string;
	slug?: string;
	branch?: string | null;
}
