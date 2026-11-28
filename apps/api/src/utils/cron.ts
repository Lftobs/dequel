const FIELD_BOUNDS = [
	{ min: 0, max: 59 },
	{ min: 0, max: 23 },
	{ min: 1, max: 31 },
	{ min: 1, max: 12 },
	{ min: 0, max: 6 },
];

const TOKEN_PATTERN = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/;
const MAX_SCAN_MINUTES = 366 * 24 * 60;
const MAX_DAY_BY_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

type FieldMatcher = (value: number) => boolean;

const expandValues = (expr: string, min: number, max: number): number[] | null => {
	if (expr === "*") return null;
	const values: number[] = [];
	for (const part of expr.split(",")) {
		const token = TOKEN_PATTERN.exec(part);
		if (!token) return null;
		const rawStart = token[1];
		const rawEnd = token[2];
		const step = token[3] ? Number(token[3]) : 1;
		if (!Number.isInteger(step) || step < 1) return null;
		if (rawStart === "*" && rawEnd !== undefined) return null;
		const start = rawStart === "*" ? min : Number(rawStart);
		const end = rawEnd === undefined ? (rawStart === "*" ? max : start) : Number(rawEnd);
		if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
		if (start < min || end > max || end < start) return null;
		for (let value = start; value <= end; value += step) values.push(value);
	}
	return values;
};

const compileField = (expr: string, index: number): FieldMatcher | null => {
	const { min, max } = FIELD_BOUNDS[index];
	if (expr === "*") return () => true;
	const values = expandValues(expr, min, max);
	if (!values) return null;
	const set = new Set(values);
	return (value: number) => set.has(value);
};

const isImpossibleCalendar = (dayOfMonthExpr: string, monthExpr: string): boolean => {
	const days = expandValues(dayOfMonthExpr, 1, 31);
	const months = expandValues(monthExpr, 1, 12);
	if (!days || !months) return false;
	const maxReachableDay = Math.max(...months.map((month) => MAX_DAY_BY_MONTH[month - 1]));
	return Math.min(...days) > maxReachableDay;
};

interface CompiledCron {
	matchers: FieldMatcher[] | null;
	impossible: boolean;
}

const compileUncached = (cron: string): CompiledCron => {
	const parts = cron.trim().split(/\s+/);
	if (parts.length !== 5) return { matchers: null, impossible: false };
	const matchers: FieldMatcher[] = [];
	for (let i = 0; i < 5; i++) {
		const matcher = compileField(parts[i], i);
		if (!matcher) return { matchers: null, impossible: false };
		matchers.push(matcher);
	}
	return { matchers, impossible: isImpossibleCalendar(parts[2], parts[3]) };
};

const compileCache = new Map<string, CompiledCron>();

const compileCron = (cron: string): CompiledCron => {
	const key = cron.trim();
	let compiled = compileCache.get(key);
	if (!compiled) {
		compiled = compileUncached(key);
		compileCache.set(key, compiled);
	}
	return compiled;
};

const isDue = (matchers: FieldMatcher[], date: Date): boolean =>
	matchers[0](date.getMinutes()) &&
	matchers[1](date.getHours()) &&
	matchers[2](date.getDate()) &&
	matchers[3](date.getMonth() + 1) &&
	matchers[4](date.getDay());

export const isValidCron = (cron: string): boolean => compileCron(cron).matchers !== null;

export const isCronDue = (cron: string, date: Date): boolean => {
	const { matchers } = compileCron(cron);
	if (!matchers) return false;
	return isDue(matchers, date);
};

export const nextCronDueAfter = (cron: string, after: Date): Date | null => {
	const { matchers, impossible } = compileCron(cron);
	if (!matchers || impossible) return null;
	let cursor = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
	for (let scanned = 0; scanned < MAX_SCAN_MINUTES; scanned++) {
		const candidate = new Date(cursor);
		if (isDue(matchers, candidate)) return candidate;
		cursor += 60_000;
	}
	return null;
};

export const lastCronDueAtOrBefore = (cron: string, at: Date): Date | null => {
	const { matchers, impossible } = compileCron(cron);
	if (!matchers || impossible) return null;
	let cursor = Math.floor(at.getTime() / 60_000) * 60_000;
	for (let scanned = 0; scanned < MAX_SCAN_MINUTES; scanned++) {
		const candidate = new Date(cursor);
		if (isDue(matchers, candidate)) return candidate;
		cursor -= 60_000;
	}
	return null;
};
