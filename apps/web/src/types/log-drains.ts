export type LogDrainDeliveryStatus = "delivered" | "failed";

export interface LogDrain {
	id: string;
	projectId: string;
	environmentId: string | null;
	environmentName: string | null;
	environmentSlug: string | null;
	name: string;
	url: string;
	hasSecret: boolean;
	extraHeaders: Record<string, string>;
	enabled: boolean;
	batchSeconds: number;
	lastCursor: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface LogDrainDelivery {
	id: string;
	drainId: string;
	status: LogDrainDeliveryStatus;
	lines: number;
	attempts: number;
	lastError: string | null;
	responseStatus: number | null;
	createdAt: string;
}

export interface LogDrainTestResult {
	status: LogDrainDeliveryStatus;
	responseStatus: number | null;
	error: string | null;
	attempts: number;
	deliveryId: string;
}

export interface CreateDrainPayload {
	name: string;
	url: string;
	secret?: string | null;
	extraHeaders?: Record<string, string>;
	environmentId?: string | null;
	enabled?: boolean;
	batchSeconds?: number;
}

export interface UpdateDrainPayload {
	name?: string;
	url?: string;
	secret?: string | null;
	extraHeaders?: Record<string, string>;
	enabled?: boolean;
	batchSeconds?: number;
}
