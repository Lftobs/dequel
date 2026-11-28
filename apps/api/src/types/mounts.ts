export type MountType = "volume" | "bind" | "file";

export interface Mount {
	id: string;
	projectId: string;
	environmentId: string | null;
	environmentName: string | null;
	environmentSlug: string | null;
	type: MountType;
	name: string;
	hostPath: string | null;
	content: string | null;
	targetPath: string;
	volumeName: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface CreateMountInput {
	name: string;
	type: MountType;
	targetPath: string;
	hostPath?: string | null;
	content?: string | null;
	environmentId?: string | null;
}

export interface UpdateMountInput {
	name?: string;
	targetPath?: string;
	hostPath?: string | null;
	content?: string | null;
	environmentId?: string | null;
}
