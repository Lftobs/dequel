const DOW_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

interface FieldExpansion {
	every: boolean;
	values: number[];
	step: number | null;
}

const expandField = (expr: string, min: number, max: number): FieldExpansion | null => {
	if (expr === "*") return { every: true, values: [], step: null };
	const values: number[] = [];
	let step: number | null = null;
	for (const part of expr.split(",")) {
		const match = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part);
		if (!match) return null;
		const partStep = match[3] ? Number(match[3]) : 1;
		if (partStep < 1) return null;
		let start: number;
		let end: number;
		if (match[1] === "*") {
			start = min;
			end = max;
		} else {
			start = Number(match[1]);
			end = match[2] ? Number(match[2]) : start;
		}
		if (start < min || end > max || end < start) return null;
		if (match[1] !== "*" && match[2] === undefined && match[3] !== undefined) step = partStep;
		if (match[1] === "*" && match[3] !== undefined) step = partStep;
		for (let value = start; value <= end; value += partStep) values.push(value);
	}
	const unique = [...new Set(values)].sort((a, b) => a - b);
	return { every: false, values: unique, step: unique.length > 1 ? step : null };
};

const formatTime = (hour: number, minute: number) => `${hour}:${String(minute).padStart(2, "0")}`;

const formatList = (values: number[], names?: string[]): string => {
	const label = (value: number) => (names ? names[value] : String(value));
	if (values.length === 1) return label(values[0]);
	if (values.length > 4) return `${values.slice(0, 3).map(label).join(", ")} and more`;
	return `${values.slice(0, -1).map(label).join(", ")} and ${label(values[values.length - 1])}`;
};

const steppedEvery = (field: FieldExpansion, max: number): number | null => {
	if (field.values.length < 2) return null;
	const step = field.values[1] - field.values[0];
	if (field.values[0] !== 0 || field.values[field.values.length - 1] !== max) return null;
	if (!field.values.every((value, index) => index === 0 || value - field.values[index - 1] === step)) return null;
	return step;
};

export const describeCron = (cron: string): string => {
	const parts = cron.trim().split(/\s+/);
	if (parts.length !== 5) return "Invalid schedule";
	const minutes = expandField(parts[0], 0, 59);
	const hours = expandField(parts[1], 0, 23);
	const daysOfMonth = expandField(parts[2], 1, 31);
	const months = expandField(parts[3], 1, 12);
	const daysOfWeek = expandField(parts[4], 0, 6);
	if (!minutes || !hours || !daysOfMonth || !months || !daysOfWeek) return "Invalid schedule";

	if (minutes.every) return "Every minute";
	const minuteStep = steppedEvery(minutes, 59);
	if (minuteStep && hours.every && daysOfMonth.every && months.every && daysOfWeek.every) {
		return `Every ${minuteStep} minutes`;
	}

	const hourStep = steppedEvery(hours, 23);
	if (hourStep && daysOfMonth.every && months.every && daysOfWeek.every) {
		return `Every ${hourStep} hours at minute ${formatList(minutes.values)}`;
	}

	if (hours.every) {
		if (!daysOfMonth.every || !months.every || !daysOfWeek.every) {
			const segments: string[] = [];
			if (!daysOfWeek.every) segments.push(`on ${formatList(daysOfWeek.values, DOW_NAMES)}`);
			if (!daysOfMonth.every) segments.push(`on day ${formatList(daysOfMonth.values)} of the month`);
			if (!months.every) segments.push(`in ${formatList(months.values, MONTH_NAMES)}`);
			return `Every hour at minute ${formatList(minutes.values)}, ${segments.join(" ")}`;
		}
		return `At minute ${formatList(minutes.values)} of every hour`;
	}

	if (minutes.values.length > 1) {
		return `Runs at hours ${formatList(hours.values)} and minutes ${formatList(minutes.values)}`;
	}

	const time = formatTime(hours.values[0], minutes.values[0]);
	if (!daysOfMonth.every || !months.every || !daysOfWeek.every) {
		const segments: string[] = [];
		if (!daysOfWeek.every) segments.push(`on ${formatList(daysOfWeek.values, DOW_NAMES)}`);
		if (!daysOfMonth.every) segments.push(`on day ${formatList(daysOfMonth.values)} of the month`);
		if (!months.every) segments.push(`in ${formatList(months.values, MONTH_NAMES)}`);
		return `Runs ${segments.join(" ")} at ${time}`;
	}

	if (hours.values.length > 1) {
		return `Daily at ${formatList(hours.values.map((hour) => formatTime(hour, minutes.values[0])))}`;
	}
	return `Daily at ${time}`;
};

export const isValidCronExpression = (cron: string): boolean => describeCron(cron) !== "Invalid schedule";
