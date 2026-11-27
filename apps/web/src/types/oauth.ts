export type OauthProviderType = "github" | "oidc";

export interface OidcConfig {
	authorizationEndpoint: string;
	tokenEndpoint: string;
	userinfoEndpoint: string;
	scopes: string;
}

export interface OauthProvider {
	id: string;
	type: OauthProviderType;
	name: string;
	clientId: string;
	hasClientSecret: boolean;
	oidcConfig: OidcConfig | null;
	enabled: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface PublicOauthProvider {
	id: string;
	type: OauthProviderType;
	name: string;
	enabled: boolean;
}

export interface OidcConfigInput {
	authorizationEndpoint?: string;
	tokenEndpoint?: string;
	userinfoEndpoint?: string;
	scopes?: string;
}

export interface CreateOauthProviderInput {
	type: OauthProviderType;
	name: string;
	clientId: string;
	clientSecret: string;
	oidcConfig?: OidcConfigInput;
	enabled?: boolean;
}

export interface UpdateOauthProviderInput {
	name?: string;
	clientId?: string;
	clientSecret?: string;
	oidcConfig?: OidcConfigInput;
	enabled?: boolean;
}
