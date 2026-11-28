import { describe, expect, it } from "bun:test";
import { isCronDue, isValidCron, lastCronDueAtOrBefore, nextCronDueAfter } from "../cron";

const local = (year: number, month: number, day: number, hour = 0, minute = 0) =>
	new Date(year, month - 1, day, hour, minute, 0, 0);

describe("isValidCron", () => {
	const cases: Array<{ cron: string; expected: boolean }> = [
		{ cron: "* * * * *", expected: true },
		{ cron: "*/5 * * * *", expected: true },
		{ cron: "1,15,30 * * * *", expected: true },
		{ cron: "10-20 * * * *", expected: true },
		{ cron: "1-10/2 * * * *", expected: true },
		{ cron: "0 0 29 2 *", expected: true },
		{ cron: "0 3 * * 0", expected: true },
		{ cron: "", expected: false },
		{ cron: "* * * *", expected: false },
		{ cron: "0 0 * * * *", expected: false },
		{ cron: "60 * * * *", expected: false },
		{ cron: "* 24 * * *", expected: false },
		{ cron: "* * 0 * *", expected: false },
		{ cron: "* * 32 * *", expected: false },
		{ cron: "* * * 13 *", expected: false },
		{ cron: "* * * * 7", expected: false },
		{ cron: "5-3 * * * *", expected: false },
		{ cron: "*/0 * * * *", expected: false },
		{ cron: "*-5 * * * *", expected: false },
		{ cron: "1, * * * *", expected: false },
		{ cron: "a * * * *", expected: false },
	];
	for (const { cron, expected } of cases) {
		it(`treats "${cron}" as ${expected ? "valid" : "invalid"}`, () => {
			expect(isValidCron(cron)).toBe(expected);
		});
	}
});

describe("isCronDue", () => {
	const cases: Array<{ cron: string; date: Date; expected: boolean }> = [
		{ cron: "* * * * *", date: local(2026, 11, 27, 10, 7), expected: true },
		{ cron: "*/5 * * * *", date: local(2026, 11, 27, 10, 0), expected: true },
		{ cron: "*/5 * * * *", date: local(2026, 11, 27, 10, 55), expected: true },
		{ cron: "*/5 * * * *", date: local(2026, 11, 27, 10, 3), expected: false },
		{ cron: "*/5 * * * *", date: local(2026, 11, 27, 10, 59), expected: false },
		{ cron: "15 * * * *", date: local(2026, 11, 27, 10, 15), expected: true },
		{ cron: "15 * * * *", date: local(2026, 11, 27, 10, 16), expected: false },
		{ cron: "10-20 * * * *", date: local(2026, 11, 27, 10, 17), expected: true },
		{ cron: "10-20 * * * *", date: local(2026, 11, 27, 10, 21), expected: false },
		{ cron: "1,15,30 * * * *", date: local(2026, 11, 27, 10, 30), expected: true },
		{ cron: "1,15,30 * * * *", date: local(2026, 11, 27, 10, 16), expected: false },
		{ cron: "1-10/2 * * * *", date: local(2026, 11, 27, 10, 6), expected: false },
		{ cron: "1-10/2 * * * *", date: local(2026, 11, 27, 10, 7), expected: true },
		{ cron: "0 3 * * *", date: local(2026, 11, 27, 3, 0), expected: true },
		{ cron: "0 3 * * *", date: local(2026, 11, 27, 15, 0), expected: false },
		{ cron: "0 0 1 * *", date: local(2026, 11, 1, 0, 0), expected: true },
		{ cron: "0 0 1 * *", date: local(2026, 11, 2, 0, 0), expected: false },
		{ cron: "0 0 29 2 *", date: local(2028, 2, 29), expected: true },
		{ cron: "0 0 29 2 *", date: local(2027, 2, 28), expected: false },
		{ cron: "0 0 28 2 *", date: local(2027, 2, 28), expected: true },
		{ cron: "0 0 31 * *", date: local(2026, 1, 31, 0, 0), expected: true },
		{ cron: "0 0 31 * *", date: local(2026, 11, 30, 0, 0), expected: false },
		{ cron: "0 0 * 2 *", date: local(2027, 2, 5, 0, 0), expected: true },
		{ cron: "0 0 * 2 *", date: local(2027, 3, 5, 0, 0), expected: false },
		{ cron: "0 12 * * 1", date: local(2026, 11, 30, 12, 0), expected: true },
		{ cron: "0 12 * * 1", date: local(2026, 11, 27, 12, 0), expected: false },
		{ cron: "0 0 * * 0", date: local(2026, 11, 29, 0, 0), expected: true },
		{ cron: "bad cron", date: local(2026, 11, 27, 10, 0), expected: false },
	];
	for (const { cron, date, expected } of cases) {
		it(`${expected ? "fires" : "does not fire"} "${cron}" at ${date.toString()}`, () => {
			expect(isCronDue(cron, date)).toBe(expected);
		});
	}

	it("evaluates day-of-week and day-of-month independently (AND semantics)", () => {
		expect(isCronDue("0 0 13 * 5", local(2026, 11, 13, 0, 0))).toBe(true);
		expect(isCronDue("0 0 13 * 5", local(2026, 11, 20, 0, 0))).toBe(false);
	});

	it("fires an always-due expression for every minute of a day", () => {
		const startOfDay = local(2026, 11, 27, 0, 0).getTime();
		let fired = 0;
		for (let minute = 0; minute < 24 * 60; minute++) {
			if (isCronDue("* * * * *", new Date(startOfDay + minute * 60_000))) fired++;
		}
		expect(fired).toBe(24 * 60);
	});
});

describe("nextCronDueAfter", () => {
	it("finds the next */5 boundary", () => {
		const next = nextCronDueAfter("*/5 * * * *", local(2026, 11, 27, 10, 3));
		expect(next?.getTime()).toBe(local(2026, 11, 27, 10, 5).getTime());
	});

	it("rolls into the next day for a daily cron", () => {
		const next = nextCronDueAfter("0 3 * * *", local(2026, 11, 27, 15, 0));
		expect(next?.getTime()).toBe(local(2026, 11, 28, 3, 0).getTime());
	});

	it("returns null for an impossible date like February 30th", () => {
		expect(nextCronDueAfter("0 0 30 2 *", local(2026, 11, 27, 10, 0))).toBeNull();
	});

	it("returns null for invalid cron expressions", () => {
		expect(nextCronDueAfter("nope", local(2026, 11, 27, 10, 0))).toBeNull();
	});
});

describe("lastCronDueAtOrBefore", () => {
	it("returns the same minute when it is due", () => {
		const last = lastCronDueAtOrBefore("*/5 * * * *", local(2026, 11, 27, 10, 5));
		expect(last?.getTime()).toBe(local(2026, 11, 27, 10, 5).getTime());
	});

	it("steps back to the previous due minute", () => {
		const last = lastCronDueAtOrBefore("*/5 * * * *", local(2026, 11, 27, 10, 9));
		expect(last?.getTime()).toBe(local(2026, 11, 27, 10, 5).getTime());
	});

	it("returns null for invalid cron expressions", () => {
		expect(lastCronDueAtOrBefore("* * *", local(2026, 11, 27, 10, 9))).toBeNull();
	});
});
