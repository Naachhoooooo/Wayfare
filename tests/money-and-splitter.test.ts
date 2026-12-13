import { describe, expect, it } from "vitest";
import { formatINR, MAX_AMOUNT_PAISE, parseRupeesToPaise } from "../src/domain/money";
import { splitEvenlyPaise } from "../src/domain/splitter";

describe("money helpers", () => {
  it("formats paise with ₹ symbol and Indian grouping", () => {
    expect(formatINR(100000)).toBe("₹1,000.00");
    expect(formatINR(125050)).toBe("₹1,250.50");
    expect(formatINR(-240000)).toBe("-₹2,400.00");
    expect(formatINR(15000000)).toBe("₹1,50,000.00");
  });

  it("parses rupees, shorthand k, /- suffix, and strict Indian/Western grouping", () => {
    expect(parseRupeesToPaise("450")).toBe(45000);
    expect(parseRupeesToPaise("₹1,250.50")).toBe(125050);
    expect(parseRupeesToPaise("rs5000")).toBe(500000);
    expect(parseRupeesToPaise("1.5k")).toBe(150000);
    expect(parseRupeesToPaise("2K")).toBe(200000);
    expect(parseRupeesToPaise("500/-")).toBe(50000);
    expect(parseRupeesToPaise("1,50,000.75")).toBe(15000075);
    expect(parseRupeesToPaise("240.5")).toBe(24050);
  });

  it("rejects zero, negative, malformed commas, 3 decimals, and amounts above safety cap", () => {
    expect(parseRupeesToPaise("0")).toBe(0);
    expect(parseRupeesToPaise("-500")).toBe(0);
    expect(parseRupeesToPaise("12,34")).toBe(0);
    expect(parseRupeesToPaise("240.999")).toBe(0);
    expect(parseRupeesToPaise("9876543210")).toBe(0);
    expect(MAX_AMOUNT_PAISE).toBe(10_000_000_000);
  });
});

describe("splitEvenlyPaise", () => {
  it("splits ₹1,000.00 across 3 participants with zero paise drift", () => {
    const splits = splitEvenlyPaise(100000, [3, 1, 2], 0);
    expect(splits).toEqual([
      { participantId: 1, amountPaise: 33334 },
      { participantId: 2, amountPaise: 33333 },
      { participantId: 3, amountPaise: 33333 },
    ]);
    expect(splits.reduce((sum, s) => sum + s.amountPaise, 0)).toBe(100000);
  });

  it("rotates odd remainder paise fairly based on rotationSeed", () => {
    const s0 = splitEvenlyPaise(100, [10, 20, 30], 0);
    const s1 = splitEvenlyPaise(100, [10, 20, 30], 1);
    const s2 = splitEvenlyPaise(100, [10, 20, 30], 2);
    expect(s0.map((s) => s.amountPaise)).toEqual([34, 33, 33]);
    expect(s1.map((s) => s.amountPaise)).toEqual([33, 34, 33]);
    expect(s2.map((s) => s.amountPaise)).toEqual([33, 33, 34]);
  });

  it("throws on invalid amount or empty participant list", () => {
    expect(() => splitEvenlyPaise(0, [1, 2])).toThrow();
    expect(() => splitEvenlyPaise(1000, [])).toThrow();
  });
});
