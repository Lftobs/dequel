import { describe, expect, it } from "bun:test";
import { base32Decode, base32Encode, currentTotpStep, generateTotpSecret, totpCodeForStep, verifyTotp } from "../totp";

const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const RFC_VECTORS: [time: number, rfcEightDigit: string, sixDigit: string][] = [
	[59, "94287082", "287082"],
	[1111111109, "07081804", "081804"],
	[1111111111, "14050471", "050471"],
	[1234567890, "89005924", "005924"],
	[2000000000, "69279037", "279037"],
	[20000000000, "65353130", "353130"],
];

describe("base32", () => {
	it("round-trips arbitrary bytes", () => {
		for (const length of [1, 10, 20, 32]) {
			const bytes = crypto.getRandomValues(new Uint8Array(length));
			const encoded = base32Encode(bytes);
			expect(base32Decode(encoded)).toEqual(bytes);
		}
	});

	it("decodes the RFC seed to its 20 ascii bytes", () => {
		expect(Buffer.from(base32Decode(RFC_SECRET)).toString("utf8")).toBe("12345678901234567890");
	});
});

describe("generateTotpSecret", () => {
	it("produces a 32 character base32 secret for 20 bytes", () => {
		const secret = generateTotpSecret();
		expect(secret).toMatch(/^[A-Z2-7]{32}$/);
		expect(base32Decode(secret).length).toBe(20);
	});

	it("generates unique secrets", () => {
		expect(generateTotpSecret()).not.toBe(generateTotpSecret());
	});
});

describe("RFC 6238 test vectors", () => {
	it("matches the appendix B vector set adapted to six digits", () => {
		for (const [time, rfcEightDigit, sixDigit] of RFC_VECTORS) {
			const step = Math.floor(time / 30);
			expect(totpCodeForStep(RFC_SECRET, step)).toBe(rfcEightDigit.slice(-6));
			expect(totpCodeForStep(RFC_SECRET, step)).toBe(sixDigit);
		}
	});

	it("matches the RFC 4226 appendix D six digit hotp values at the same steps", () => {
		const expected = [
			"755224",
			"287082",
			"359152",
			"969429",
			"338314",
			"254676",
			"287922",
			"162583",
			"399871",
			"520489",
		];
		for (let step = 0; step < expected.length; step++) {
			expect(totpCodeForStep(RFC_SECRET, step)).toBe(expected[step]);
		}
	});
});

describe("verifyTotp window", () => {
	it("accepts the current step", () => {
		const step = currentTotpStep();
		const result = verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step), null, step);
		expect(result).toEqual({ valid: true, step });
	});

	it("accepts one step behind and one step ahead", () => {
		const step = currentTotpStep();
		expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step - 1), null, step)).toEqual({
			valid: true,
			step: step - 1,
		});
		expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step + 1), null, step)).toEqual({
			valid: true,
			step: step + 1,
		});
	});

	it("rejects two steps away", () => {
		const step = currentTotpStep();
		expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step + 2), null, step).valid).toBe(false);
		expect(verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step - 2), null, step).valid).toBe(false);
	});
});

describe("verifyTotp replay protection", () => {
	it("rejects a code at or before the last used step", () => {
		const step = currentTotpStep();
		const used = verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step), step, step);
		expect(used.valid).toBe(false);
		const staleWindow = verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step - 1), step, step);
		expect(staleWindow.valid).toBe(false);
	});

	it("accepts a fresh step after the last used step", () => {
		const step = currentTotpStep();
		const next = verifyTotp(RFC_SECRET, totpCodeForStep(RFC_SECRET, step + 1), step, step);
		expect(next).toEqual({ valid: true, step: step + 1 });
	});
});

describe("verifyTotp input handling", () => {
	it("rejects malformed codes", () => {
		const step = currentTotpStep();
		expect(verifyTotp(RFC_SECRET, "12345", null, step).valid).toBe(false);
		expect(verifyTotp(RFC_SECRET, "1234567", null, step).valid).toBe(false);
		expect(verifyTotp(RFC_SECRET, "abcdef", null, step).valid).toBe(false);
		expect(verifyTotp(RFC_SECRET, "", null, step).valid).toBe(false);
	});

	it("tolerates spaces in codes", () => {
		const step = currentTotpStep();
		const spaced = ` ${totpCodeForStep(RFC_SECRET, step).slice(0, 3)} ${totpCodeForStep(RFC_SECRET, step).slice(3)} `;
		expect(verifyTotp(RFC_SECRET, spaced, null, step)).toEqual({ valid: true, step });
	});
});
