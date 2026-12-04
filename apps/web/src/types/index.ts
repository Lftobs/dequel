import type { Environment } from "./environments";

export * from "./environments";
export * from "./identity";

export type DeploymentStatus = "pending" | "building" | "deploying" | "running" | "failed" | "inactive";
export type SourceType = "git" | "upload" | "image" | "compose";
export type LogStage = "build" | "deploy" | "system";
export type DatabaseType =
	| "postgresql"
	| "mysql"
	| "mariadb"
	| "redis"
	| "dragonfly"
	| "keydb"
	| "mongodb"
	| "clickhouse";
export type DatabaseStatus =
	| "provisioning"
	| "running"
	| "stopped"
	| "restarting"
	| "deleting"
	| "deletion_failed"
	| "failed";
export type DomainType = "base" | "custom";
export type DomainValidationStatus = "pending" | "verified" | "failed";
export type SslStatus = "pending" | "provisioned" | "failed";
export type ServerStatus = "pending" | "connected" | "disconnected" | "failed";
export type AlertChannel = "email" | "slack" | "webhook";
export type AlertType = "cpu" | "memory" | "downtime" | "cert_expiry";
export type GitProvider = "github" | "gitlab" | "bitbucket" | "gitea" | "generic";
export type GitCloneMode = "shallow" | "full";
export type ImagePullPolicy = "always" | "if-not-present" | "never";
export type RestartPolicy = "no" | "always" | "unless-stopped" | "on-failure";
export type BuildCachePolicy = "default" | "no-cache";
export type HealthCheckType = "none" | "http" | "tcp" | "command";
export type ComposeMode = "managed" | "raw";
export type DomainTlsMode = "auto" | "custom" | "dns";
export type NotificationEvent =
	| "deployment_failed"
	| "deployment_succeeded"
	| "backup_failed"
	| "backup_succeeded"
	| "server_offline"
	| "alert";

export interface HealthCheckConfig {
	type: HealthCheckType;
	path?: string | null;
	port?: number | null;
	command?: string | null;
	intervalSeconds?: number | null;
	timeoutSeconds?: number | null;
	startPeriodSeconds?: number | null;
	retries?: number | null;
}

export interface Project {
	id: string;
	serverId: string | null;
	teamId: string | null;
	name: string;
	description: string | null;
	repoUrl: string | null;
	repoBranch: string | null;
	baseDomain: string | null;
	cpuLimit: number | null;
	memoryLimitMb: number | null;
	port: number | null;
	sourceDir: string | null;
	sourceType: string;
	projectType: string;
	buildType: string;
	composeService?: string | null;
	composePort?: number | null;
	composeServices?: string | null;
	composeMode?: ComposeMode;
	composeNetworks?: string[];
	buildCommand: string | null;
	installCommand?: string | null;
	outputDir?: string | null;
	startCommand: string | null;
	gitProvider: GitProvider;
	hasGitToken: boolean;
	gitCloneMode: GitCloneMode;
	gitSubmodules: boolean;
	gitLfs: boolean;
	watchPaths: string[];
	buildArgs: Record<string, string>;
	buildCachePolicy: BuildCachePolicy;
	addHosts: string[];
	customRunOptions: string[];
	dockerfilePath: string | null;
	dockerTarget: string | null;
	imageRef: string | null;
	imagePullPolicy: ImagePullPolicy;
	registryId: string | null;
	healthCheck: HealthCheckConfig | null;
	restartPolicy: RestartPolicy;
	restartMaxRetries: number | null;
	stopGracePeriodSeconds: number | null;
	preDeployCommand: string | null;
	postDeployCommand: string | null;
	cancelOlderDeployments: boolean;
	tags: string[];
	deployWebhookToken: string | null;
	maintenanceEnabled: boolean;
	maintenanceMessage: string | null;
	hasGithubToken?: boolean;
	environments?: Environment[];
	createdAt: string;
	updatedAt: string;
}

export interface CreateProjectInput {
	name: string;
	serverId?: string | null;
	teamId?: string | null;
	description?: string;
	baseDomain?: string;
	repoUrl?: string;
	repoBranch?: string;
	cpuLimit?: number;
	memoryLimitMb?: number;
	port?: number | null;
	sourceDir?: string;
	sourceType?: string;
	projectType?: string;
	buildType?: string;
	buildCommand?: string | null;
	installCommand?: string | null;
	outputDir?: string | null;
	startCommand?: string | null;
	composeService?: string | null;
	composePort?: number | null;
	composeServices?: string | null;
	gitProvider?: GitProvider;
	gitToken?: string | null;
	gitCloneMode?: GitCloneMode;
	gitSubmodules?: boolean;
	gitLfs?: boolean;
	watchPaths?: string[];
	buildArgs?: Record<string, string>;
	buildCachePolicy?: BuildCachePolicy;
	addHosts?: string[];
	customRunOptions?: string[];
	dockerfilePath?: string | null;
	dockerTarget?: string | null;
	imageRef?: string | null;
	imagePullPolicy?: ImagePullPolicy;
	registryId?: string | null;
	healthCheck?: HealthCheckConfig | null;
	restartPolicy?: RestartPolicy;
	restartMaxRetries?: number | null;
	stopGracePeriodSeconds?: number | null;
	preDeployCommand?: string | null;
	postDeployCommand?: string | null;
	cancelOlderDeployments?: boolean;
	tags?: string[];
	maintenanceEnabled?: boolean;
	maintenanceMessage?: string | null;
}

export interface Deployment {
	id: string;
	projectId: string | null;
	serverId: string | null;
	sourceType: SourceType;
	sourceRef: string;
	status: DeploymentStatus;
	imageTag: string | null;
	containerName: string | null;
	routePath: string | null;
	liveUrl: string | null;
	branch: string | null;
	commitSha: string | null;
	replicas: number;
	environmentId: string | null;
	environmentName: string | null;
	environmentSlug: string | null;
	failureReason: string | null;
	finishedAt: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface Volume {
	id: string;
	projectId: string;
	mountPath: string;
	sizeMb: number | null;
	dockerVolumeName: string | null;
	createdAt: string;
	managed?: boolean;
}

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

export interface CreateMountPayload {
	name: string;
	type: MountType;
	targetPath: string;
	hostPath?: string | null;
	content?: string | null;
	environmentId?: string | null;
}

export interface UpdateMountPayload {
	name?: string;
	targetPath?: string;
	hostPath?: string | null;
	content?: string | null;
	environmentId?: string | null;
}

export interface MountBackup {
	id: string;
	targetId: string;
	targetType: string;
	engine: string;
	filename: string | null;
	storageType: string;
	storagePath: string | null;
	sizeBytes: number | null;
	isEncrypted: boolean;
	error: string | null;
	status: "pending" | "dumping" | "compressing" | "uploading" | "completed" | "failed";
	createdAt: string;
	completedAt: string | null;
}

export interface Database {
	id: string;
	projectId: string | null;
	name: string;
	type: DatabaseType;
	version: string | null;
	databaseName: string;
	username: string;
	password: string;
	internalHost: string;
	internalPort: number;
	cpuLimit: number | null;
	memoryLimitMb: number | null;
	storageLimitMb: number | null;
	storageUsedMb: number;
	publicAccess: boolean;
	allowPublicAccessFromAnywhere: boolean;
	allowedCidrs: string[];
	externalPort: number | null;
	proxyContainerName: string | null;
	volumeName: string;
	connectionString: string;
	status: DatabaseStatus;
	containerName: string | null;
	backupEnabled?: boolean;
	backupSchedule?: string;
	backupRetention?: number;
	createdAt: string;
	updatedAt: string;
}

export interface Domain {
	id: string;
	projectId: string;
	domain: string;
	type: DomainType;
	validationStatus: DomainValidationStatus;
	sslStatus: SslStatus;
	cloudflareProxied?: boolean;
	targetService: string | null;
	targetPort: number | null;
	tlsMode: DomainTlsMode;
	hasCustomCertificate: boolean;
	basicAuthUser: string | null;
	hasBasicAuthPassword: boolean;
	httpsRedirect: boolean;
	gzip: boolean;
	noindex: boolean;
	wwwRedirect: boolean;
	pathPrefix: string | null;
	stripPrefix: boolean;
	rawSnippet: string | null;
	environmentId: string | null;
	environmentName: string | null;
	environmentSlug: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface CreateDomainInput {
	domain: string;
	type?: DomainType;
	environmentId?: string;
	targetService?: string | null;
	targetPort?: number | null;
	cloudflareProxied?: boolean;
	tlsMode?: DomainTlsMode;
	certificate?: string | null;
	certificateKey?: string | null;
	basicAuthUser?: string | null;
	basicAuthPassword?: string | null;
	httpsRedirect?: boolean;
	gzip?: boolean;
	noindex?: boolean;
	wwwRedirect?: boolean;
	pathPrefix?: string | null;
	stripPrefix?: boolean;
	rawSnippet?: string | null;
}

export interface Registry {
	id: string;
	name: string;
	serverId: string | null;
	url: string;
	username: string;
	hasPassword: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface NotificationChannel {
	id: string;
	name: string;
	channel: string;
	destination: string | null;
	enabled: boolean;
	events: NotificationEvent[];
	createdAt: string;
	updatedAt: string;
}

export interface AuditLog {
	id: string;
	actorType: string;
	actorId: string;
	action: string;
	resourceType: string;
	resourceId: string | null;
	details: Record<string, unknown>;
	ipAddress: string | null;
	userAgent: string | null;
	createdAt: string;
}

export interface ScalingPolicy {
	id: string;
	projectId: string;
	minReplicas: number;
	maxReplicas: number;
	cpuThresholdPercent: number;
	memoryThresholdPercent: number;
	cooldownSeconds: number;
	enabled: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface Server {
	id: string;
	name: string;
	host: string;
	port: number;
	mode: "local" | "ssh" | "agent";
	sshUser?: string | null;
	agentId: string | null;
	agentVersion: string | null;
	peerIp: string | null;
	capabilities: Record<string, unknown>;
	labels: Record<string, string>;
	status: ServerStatus;
	cpuTotal: number | null;
	memoryTotalMb: number | null;
	diskTotalMb: number | null;
	cpuUsedPercent: number | null;
	memoryUsedMb: number | null;
	lastHeartbeat: string | null;
	registeredAt: string | null;
	revokedAt: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface ApiKey {
	id: string;
	name: string;
	keyHash: string;
	permissions: string;
	projectId: string | null;
	pausedAt: string | null;
	rawKey?: string;
	createdAt: string;
	lastUsedAt: string | null;
}

export interface Alert {
	id: string;
	projectId: string;
	type: AlertType;
	threshold: number | null;
	durationSeconds: number | null;
	channel: AlertChannel;
	destination: string | null;
	enabled: boolean;
	createdAt: string;
}

export interface Log {
	id: number;
	deploymentId: string;
	sequence: number;
	stage: LogStage;
	message: string;
	createdAt: string;
}

export interface GithubRepo {
	id: number;
	name: string;
	fullName: string;
	cloneUrl: string;
	sshUrl: string;
	description: string | null;
	language: string | null;
	private: boolean;
	defaultBranch: string;
	owner: { login: string; avatarUrl: string };
}

export interface SmtpSettingsStatus {
	configured: boolean;
	host?: string;
	port?: number;
	user?: string;
	fromAddress?: string;
}

export interface GithubIntegrationStatus {
	configured: boolean;
	clientId?: string;
	appName?: string;
	hasWebhookSecret?: boolean;
}

export interface LlmKeyStatus {
	provider: string;
	configured: boolean;
	baseUrl: string | null;
	models: string[];
}

export type DiagCause = "user-source" | "dequel-source" | "unknown";

export interface DiagRun {
	id: string;
	deploymentId: string;
	provider: string;
	model: string;
	status: "running" | "done" | "error";
	currentStage: string | null;
	cause: DiagCause | null;
	report: {
		cause: DiagCause;
		userFix?: { title: string; body: string; suggestedDiff: string | null };
		dequelReport?: { problem: string; cause: string; proposedFix: string };
	} | null;
	error: string | null;
	createdAt: string;
}

export interface DiagStage {
	stage: string;
	payload: unknown;
}

export interface ActiveDiagRun {
	id: string;
	deploymentId: string;
	projectId: string | null;
	projectName: string | null;
	provider: string;
	model: string;
	currentStage: string | null;
	createdAt: string;
}

export interface BackupJob {
	id: string;
	targetId: string;
	targetType: string;
	engine: string;
	filename: string | null;
	storageType: string;
	storagePath: string | null;
	sizeBytes: number | null;
	error: string | null;
	status: "pending" | "dumping" | "compressing" | "uploading" | "completed" | "failed";
	createdAt: string;
	completedAt: string | null;
}

export interface RestoreTestRecord {
	id: string;
	backupId: string;
	targetId: string;
	serverId: string | null;
	kind: "test" | "restore";
	status: "running" | "passed" | "failed";
	error: string | null;
	startedAt: string;
	completedAt: string | null;
}

export interface DatabaseImport {
	id: string;
	databaseId: string;
	sourceType: "upload" | "url" | "text";
	filename: string | null;
	sizeBytes: number | null;
	status: "pending" | "running" | "completed" | "failed";
	error: string | null;
	createdAt: string;
	completedAt: string | null;
}

export interface BackupStorageSettingsData {
	type: "local" | "s3";
	path?: string;
	s3Endpoint?: string;
	s3AccessKeyId?: string;
	s3SecretAccessKey?: string;
	s3Bucket?: string;
	s3Region?: string;
	systemBackupSchedule?: string;
	systemBackupRetention?: number;
}

export interface QueryExecResult {
	rows: Record<string, unknown>[];
	columns: string[];
	affectedRows?: number;
	executionTimeMs: number;
	rawOutput?: string;
}

export interface TableInfo {
	name: string;
	rowCount?: number;
	type?: string;
}

export interface TemplateVarMeta {
	key: string;
	label: string;
	description?: string;
	default?: string;
	secret: boolean;
	required: boolean;
}

export interface DeployTemplateMeta {
	key: string;
	name: string;
	description: string;
	category: string;
	docsUrl?: string;
	service: string;
	port: number;
	vars: TemplateVarMeta[];
}

export interface TemplateDeployResult {
	project: { id: string };
	deployment: { id: string };
}
