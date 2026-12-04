import { describe, expect, it } from "bun:test";
import { isValidCidr, validateDatabaseCreate } from "../validation";

const acceptsType = (type: string): boolean => {
	const result = validateDatabaseCreate({ name: "orders", type, allowPublicAccessFromAnywhere: true });
	if (!result.ok) throw new Error(`unexpected rejection for ${type}: ${result.error}`);
	return result.ok;
};

describe("database input validation", () => {
	it("accepts every supported engine type", () => {
		expect(acceptsType("postgresql")).toBe(true);
		expect(acceptsType("mysql")).toBe(true);
		expect(acceptsType("mariadb")).toBe(true);
		expect(acceptsType("redis")).toBe(true);
		expect(acceptsType("dragonfly")).toBe(true);
		expect(acceptsType("keydb")).toBe(true);
		expect(acceptsType("mongodb")).toBe(true);
		expect(acceptsType("clickhouse")).toBe(true);
	});

	it("rejects unsupported engine types", () => {
		const result = validateDatabaseCreate({ name: "orders", type: "oracle" });
		expect(result.ok).toBe(false);
		expect(result.ok === false && result.error).toContain("type must be");
	});

	it("accepts public access with an IPv4 allowlist", () => {
		const result = validateDatabaseCreate({
			name: "orders",
			type: "postgresql",
			allowedCidrs: ["203.0.113.4/32"],
		});
		expect(result.ok).toBe(true);
	});

	it("rejects public access without an allowlist or explicit allow-anywhere", () => {
		const result = validateDatabaseCreate({ name: "orders", type: "postgresql" });
		expect(result.ok).toBe(false);
	});

	it("allows private-only databases without an allowlist", () => {
		const result = validateDatabaseCreate({
			name: "orders",
			type: "postgresql",
			publicAccess: false,
		});
		expect(result.ok).toBe(true);
	});

	it("preserves explicit backup settings including disabled backup", () => {
		const result = validateDatabaseCreate({
			name: "orders",
			type: "postgresql",
			publicAccess: false,
			backupEnabled: false,
			backupSchedule: "0 0 * * *",
			backupRetention: 14,
		});
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.input.backupEnabled).toBe(false);
			expect(result.input.backupSchedule).toBe("0 0 * * *");
			expect(result.input.backupRetention).toBe(14);
		}
	});

	it("validates IPv4 CIDRs and rejects IPv6 ranges", () => {
		expect(isValidCidr("10.0.0.0/8")).toBe(true);
		expect(isValidCidr("203.0.113.4")).toBe(true);
		expect(isValidCidr("2001:db8::/32")).toBe(false);
		expect(isValidCidr("10.0.0.1/33")).toBe(false);
		expect(isValidCidr("not-an-ip/24")).toBe(false);
	});

	it("rejects more than 20 allowed CIDRs", () => {
		const result = validateDatabaseCreate({
			name: "orders",
			type: "postgresql",
			allowedCidrs: Array.from({ length: 21 }, (_, index) => `10.0.${index}.0/24`),
		});
		expect(result.ok).toBe(false);
	});

	it("rejects unsafe image versions", () => {
		const result = validateDatabaseCreate({
			name: "orders",
			type: "postgresql",
			version: "latest;evil",
			allowPublicAccessFromAnywhere: true,
		});
		expect(result.ok).toBe(false);
	});

	it("rejects non-string names without crashing", () => {
		const result = validateDatabaseCreate({
			name: { evil: true },
			type: "postgresql",
			allowPublicAccessFromAnywhere: true,
		} as never);
		expect(result.ok).toBe(false);
	});

	it("rejects numeric versions without crashing", () => {
		const result = validateDatabaseCreate({
			name: "orders",
			type: "postgresql",
			version: 18,
			allowPublicAccessFromAnywhere: true,
		} as never);
		expect(result.ok).toBe(false);
	});

	it("rejects numeric names without crashing", () => {
		const result = validateDatabaseCreate({
			name: 42,
			type: "postgresql",
			allowPublicAccessFromAnywhere: true,
		} as never);
		expect(result.ok).toBe(false);
	});
});
