import { describe, expect, it } from "vitest";
import { parseBareAmountOnly, parseExpenseString } from "../src/domain/parser";

const FIXED_NOW = Date.parse("2026-11-24T06:00:00Z"); // 2026-11-24 11:30 IST

describe("parseExpenseString", () => {
  it("extracts trailing amount on quantity-first Indian phrasing '2 shawarma 240' and 'shawarma 200'", () => {
    const res = parseExpenseString("2 shawarma 240", { strictChatFilter: false, nowMs: FIXED_NOW });
    expect(res.isAmbiguous).toBe(false);
    expect(res.amountPaise).toBe(24000);
    expect(res.description).toBe("2 shawarma");
    expect(res.category).toBe("Food");
    expect(res.paymentMethod).toBe("UPI");
    expect(res.expenseDate).toBe("2026-11-24");

    const simple = parseExpenseString("shawarma 200", { strictChatFilter: false, nowMs: FIXED_NOW });
    expect(simple.isExpenseCandidate).toBe(true);
    expect(simple.isAmbiguous).toBe(false);
    expect(simple.amountPaise).toBe(20000);
    expect(simple.description).toBe("shawarma");
    expect(simple.category).toBe("Food");
    expect(parseBareAmountOnly("shawarma 200")).toBeNull();
  });

  it("handles k shorthand, /- suffix, and repeated number substrings cleanly", () => {
    const r1 = parseExpenseString("1.5k food cash", { strictChatFilter: false, nowMs: FIXED_NOW });
    expect(r1.amountPaise).toBe(150000);
    expect(r1.paymentMethod).toBe("CASH");
    expect(r1.description).toBe("food");

    const r2 = parseExpenseString("500/- petrol", { strictChatFilter: false, nowMs: FIXED_NOW });
    expect(r2.amountPaise).toBe(50000);
    expect(r2.description).toBe("petrol");
    expect(r2.category).toBe("Travel");

    const r3 = parseExpenseString("200ml water 200", { strictChatFilter: false, nowMs: FIXED_NOW });
    expect(r3.amountPaise).toBe(20000);
    expect(r3.description).toBe("200ml water");

    const r4 = parseExpenseString("₹  450.50 coffee", { strictChatFilter: false, nowMs: FIXED_NOW });
    expect(r4.amountPaise).toBe(45050);
    expect(r4.description).toBe("coffee");
  });

  it("supports accountant payer overrides (by:jo / @jo paid) and exclusive only:@ splits", () => {
    const r1 = parseExpenseString("by:jo 1200 dinner #Goa2026", { strictChatFilter: true, nowMs: FIXED_NOW });
    expect(r1.payerAlias).toBe("jo");
    expect(r1.amountPaise).toBe(120000);
    expect(r1.tag).toBe("#Goa2026");
    expect(r1.description).toBe("dinner");

    const r2 = parseExpenseString("@viz paid 900 cab only:@jo @prince", { strictChatFilter: true, nowMs: FIXED_NOW });
    expect(r2.payerAlias).toBe("viz");
    expect(r2.excludePayer).toBe(true);
    expect(r2.targetAliases).toEqual(["jo", "prince"]);
    expect(r2.amountPaise).toBe(90000);
  });

  it("extracts pool source + cash method, ignores removed kitty aliases, and parses relative yesterday date", () => {
    const r1 = parseExpenseString("500 fuel from pool cash", { strictChatFilter: true, nowMs: FIXED_NOW });
    expect(r1.paymentSource).toBe("KITTY");
    expect(r1.paymentMethod).toBe("CASH");
    expect(r1.amountPaise).toBe(50000);
    expect(r1.description).toBe("fuel");

    const rPool = parseExpenseString("600 snacks pool", { strictChatFilter: true, nowMs: FIXED_NOW });
    expect(rPool.paymentSource).toBe("KITTY");
    expect(rPool.paymentMethod).toBe("UPI");
    expect(rPool.description).toBe("snacks");

    // Legacy kitty / #kitty aliases were removed in v3.2
    const legacy = parseExpenseString("500 fuel from kitty", { strictChatFilter: true, nowMs: FIXED_NOW });
    expect(legacy.paymentSource).toBe("PERSONAL");

    const r2 = parseExpenseString("yesterday 400 swiggy", { strictChatFilter: false, nowMs: FIXED_NOW });
    expect(r2.amountPaise).toBe(40000);
    expect(r2.expenseDate).toBe("2026-11-23");
    expect(r2.category).toBe("Food");
  });

  it("infers Hinglish, Indian brands, and emojis into categories", () => {
    expect(parseExpenseString("350 blinkit").category).toBe("Groceries");
    expect(parseExpenseString("1200 creatine").category).toBe("Health");
    expect(parseExpenseString("🍕 650").category).toBe("Food");
    expect(parseExpenseString("450 kirana sabzi").category).toBe("Groceries");
    expect(parseExpenseString("800 jio recharge").category).toBe("Bills");
  });

  it("rejects banter, times, OTPs, phone numbers, and date-first day numbers", () => {
    expect(parseExpenseString("reaching hotel in 10 mins?", { strictChatFilter: true }).isExpenseCandidate).toBe(false);
    expect(parseExpenseString("call me at 5", { strictChatFilter: false }).isAmbiguous).toBe(true);
    expect(parseExpenseString("your otp 482910", { strictChatFilter: false }).isExpenseCandidate).toBe(false);
    expect(parseExpenseString("9876543210 call", { strictChatFilter: false }).isExpenseCandidate).toBe(false);

    const dateFirst = parseExpenseString("20 nov 500 cab", { strictChatFilter: false });
    expect(dateFirst.amountPaise).toBe(50000);
    expect(dateFirst.description).toBe("20 nov cab");
    expect(dateFirst.category).toBe("Travel");

    const dateTrailing = parseExpenseString("20 nov cab 500", { strictChatFilter: false });
    expect(dateTrailing.amountPaise).toBe(50000);
    expect(dateTrailing.description).toBe("20 nov cab");

    const dateOnly = parseExpenseString("20 nov", { strictChatFilter: false });
    expect(dateOnly.isAmbiguous).toBe(true);
  });
});

describe("parseBareAmountOnly (guided wizard trigger)", () => {
  it("detects standalone rupee amounts in all common Indian formats", () => {
    expect(parseBareAmountOnly("450")).toBe(45000);
    expect(parseBareAmountOnly("₹450")).toBe(45000);
    expect(parseBareAmountOnly("rs 1.5k")).toBe(150000);
    expect(parseBareAmountOnly("Rs. 1,200.50")).toBe(120050);
    expect(parseBareAmountOnly("500/-")).toBe(50000);
    expect(parseBareAmountOnly("2k rs")).toBe(200000);
    expect(parseBareAmountOnly("INR 75")).toBe(7500);
  });

  it("returns null for instant one-liners, commands, tags, zero, and 10-digit phone numbers", () => {
    expect(parseBareAmountOnly("450 petrol")).toBeNull();
    expect(parseBareAmountOnly("dinner 1200")).toBeNull();
    expect(parseBareAmountOnly("/add 450")).toBeNull();
    expect(parseBareAmountOnly("450 #Goa2026")).toBeNull();
    expect(parseBareAmountOnly("450 @jo")).toBeNull();
    expect(parseBareAmountOnly("0")).toBeNull();
    expect(parseBareAmountOnly("9876543210")).toBeNull();
    expect(parseBareAmountOnly("hello world")).toBeNull();
  });
});
