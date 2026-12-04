import { describe, expect, it } from "bun:test";
import { buildConnectionString, internalPortFor } from "../repo/databases";

describe("database connection helpers", () => {
	it("maps each engine to its internal port", () => {
		expect(internalPortFor("postgresql")).toBe(5432);
		expect(internalPortFor("mysql")).toBe(3306);
		expect(internalPortFor("mariadb")).toBe(3306);
		expect(internalPortFor("clickhouse")).toBe(9000);
		expect(internalPortFor("redis")).toBe(6379);
		expect(internalPortFor("dragonfly")).toBe(6379);
		expect(internalPortFor("keydb")).toBe(6379);
		expect(internalPortFor("mongodb")).toBe(27017);
	});

	it("builds engine-specific connection strings", () => {
		expect(buildConnectionString("mariadb", "u", "p", "h", 3306, "db")).toBe("mariadb://u:p@h:3306/db");
		expect(buildConnectionString("clickhouse", "u", "p", "h", 9000, "db")).toBe("clickhouse://u:p@h:9000/db");
		expect(buildConnectionString("dragonfly", "u", "p", "h", 6379, "db")).toBe("redis://:p@h:6379");
		expect(buildConnectionString("keydb", "u", "", "h", 6379, "db")).toBe("redis://h:6379");
		expect(buildConnectionString("mysql", "u", "p", "h", 3306, "db")).toBe("mysql://u:p@h:3306/db");
		expect(buildConnectionString("mongodb", "u", "p", "h", 27017, "db")).toBe(
			"mongodb://u:p@h:27017/db?authSource=admin",
		);
		expect(buildConnectionString("postgresql", "u", "p", "h", 5432, "db")).toBe("postgresql://u:p@h:5432/db");
	});
});
