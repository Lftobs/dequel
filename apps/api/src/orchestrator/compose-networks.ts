import { readFile } from "node:fs/promises";
import { isMap, isScalar, parseDocument } from "yaml";
import type { Server } from "../types";
import { dockerBin } from "../utils/docker-bin";
import { dockerRun } from "../utils/docker-run";

export const COMPOSE_NETWORKS_OVERRIDE_FILE = "dequel-networks-override.yml";

export const buildComposeNetworkOverrideYaml = (
	serviceNetworks: Record<string, string[]>,
	networks: string[],
): string => {
	const external = [...new Set(networks.map((n) => n.trim()).filter(Boolean))];
	if (external.length === 0) return "";
	const serviceEntries = Object.entries(serviceNetworks).filter(([name]) => name.trim());
	if (serviceEntries.length === 0) return "";

	const lines = ["services:"];
	for (const [serviceName, base] of serviceEntries) {
		const merged = [...base, ...external.filter((n) => !base.includes(n))];
		if (merged.length === 0) continue;
		lines.push(`  ${serviceName}:`);
		lines.push("    networks:");
		for (const network of merged) {
			lines.push(`      - ${network}`);
		}
	}
	lines.push("networks:");
	for (const network of external) {
		lines.push(`  ${network}:`);
		lines.push("    external: true");
	}
	return `${lines.join("\n")}\n`;
};

export interface ComposeNetworkModel {
	serviceNetworks: Record<string, string[]>;
	declaredNetworks: Set<string>;
	externalNetworks: Set<string>;
}

export const parseComposeNetworkModel = (composeText: string): ComposeNetworkModel => {
	const serviceNetworks: Record<string, string[]> = {};
	const declaredNetworks = new Set<string>();
	const externalNetworks = new Set<string>();
	const empty = { serviceNetworks, declaredNetworks, externalNetworks };
	let doc: any;
	try {
		doc = parseDocument(composeText);
	} catch {
		return empty;
	}
	if (doc.errors.length > 0) return empty;

	const topNetworks = doc.get("networks");
	if (isMap(topNetworks)) {
		for (const item of topNetworks.items) {
			if (!isScalar(item.key) || typeof item.key.value !== "string") continue;
			const key = item.key.value;
			declaredNetworks.add(key);
			if (!isMap(item.value)) continue;
			const external = item.value.get("external");
			const isExternal = external === true || (isScalar(external) && external.value === true) || isMap(external);
			if (isExternal) {
				externalNetworks.add(key);
				const scalarString = (value: unknown): string | null => {
					if (isScalar(value)) return typeof value.value === "string" ? value.value : null;
					return typeof value === "string" && value ? value : null;
				};
				const names = [item.value.get("name"), isMap(external) ? external.get("name") : undefined];
				for (const candidate of names) {
					const resolved = scalarString(candidate);
					if (resolved) externalNetworks.add(resolved);
				}
			}
		}
	}

	const services = doc.get("services");
	if (isMap(services)) {
		for (const item of services.items) {
			const name = isScalar(item.key) && typeof item.key.value === "string" ? item.key.value : "";
			if (!name || !isMap(item.value)) continue;
			if (item.value.get("network_mode") !== undefined) continue;
			const serviceNetworksValue = item.value.get("networks");
			if (isMap(serviceNetworksValue)) {
				serviceNetworks[name] = serviceNetworksValue.items
					.map((entry: any) => (isScalar(entry.key) ? String(entry.key.value) : ""))
					.filter(Boolean);
			} else if (
				Array.isArray(serviceNetworksValue?.items) &&
				serviceNetworksValue.items.every((entry: any) => isScalar(entry))
			) {
				serviceNetworks[name] = serviceNetworksValue.items.map((entry: any) => String(entry.value));
			} else {
				serviceNetworks[name] = ["default"];
			}
		}
	}
	return { serviceNetworks, declaredNetworks, externalNetworks };
};

export const findUndeclaredRawNetworks = (networks: string[], model: ComposeNetworkModel): string[] =>
	networks.filter((name) => !model.externalNetworks.has(name));

export const verifyExternalNetworks = async (networks: string[], server: Server | null): Promise<void> => {
	for (const name of networks) {
		try {
			await dockerRun(dockerBin, ["network", "inspect", name], server);
		} catch {
			throw new Error(`External network "${name}" does not exist on server "${server?.name ?? "local"}"`);
		}
	}
};

export const buildNetworkOverrideForFile = async (composeFile: string, networks: string[]): Promise<string> => {
	if (networks.length === 0) return "";
	const model = parseComposeNetworkModel(await readFile(composeFile, "utf8"));
	return buildComposeNetworkOverrideYaml(model.serviceNetworks, networks);
};
