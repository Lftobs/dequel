import type {
	CreateOauthProviderInput,
	OauthProvider,
	PublicOauthProvider,
	UpdateOauthProviderInput,
} from "../types/oauth";
import { apiFetch } from "./http";

export const listLoginProviders = () => apiFetch<PublicOauthProvider[]>("/auth/oauth/providers");

export const listOauthProviders = () => apiFetch<OauthProvider[]>("/oauth-providers");

export const createOauthProvider = (data: CreateOauthProviderInput) =>
	apiFetch<OauthProvider>("/oauth-providers", {
		method: "POST",
		body: JSON.stringify(data),
	});

export const updateOauthProvider = (id: string, data: UpdateOauthProviderInput) =>
	apiFetch<OauthProvider>(`/oauth-providers/${id}`, {
		method: "PATCH",
		body: JSON.stringify(data),
	});

export const deleteOauthProvider = (id: string) =>
	apiFetch<void>(`/oauth-providers/${id}`, {
		method: "DELETE",
	});
