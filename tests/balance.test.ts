import { describe, expect, it } from "vitest";
import { parseAddBalanceCommand, parsePocketArg } from "../src/domain/balance-parser";
import { BalanceCreditRecord } from "../src/types/domain";
import { renderBalanceAddedCard, renderBudgetUpdatedCard } from "../src/ui/cards";

describe("Personal Balance Credits Parser (/addbal & /pocket ±deltas)", () => {
  it("parses /addbal amounts, notes, and payment methods deterministically", () => {
    expect(parseAddBalanceCommand("5000 salary upi")).toEqual({
      amountPaise: 500000,
      paymentMethod: "UPI",
      note: "salary",
    });

    expect(parseAddBalanceCommand("1200 refund")).toEqual({
      amountPaise: 120000,
      paymentMethod: "UPI",
      note: "refund",
    });

    expect(parseAddBalanceCommand("2.5k freelance cash")).toEqual({
      amountPaise: 250000,
      paymentMethod: "CASH",
      note: "freelance",
    });

    expect(parseAddBalanceCommand("cashback ₹750.50 card")).toEqual({
      amountPaise: 75050,
      paymentMethod: "CARD",
      note: "cashback",
    });

    expect(parseAddBalanceCommand("+3000")).toEqual({
      amountPaise: 300000,
      paymentMethod: "UPI",
      note: "Balance Top-up",
    });

    expect(parseAddBalanceCommand("1500 cash", "Pocket Money")).toEqual({
      amountPaise: 150000,
      paymentMethod: "CASH",
      note: "Pocket Money",
    });

    expect(parseAddBalanceCommand("from mom 4k gpay")).toEqual({
      amountPaise: 400000,
      paymentMethod: "UPI",
      note: "mom",
    });
  });

  it("rejects empty or invalid /addbal inputs", () => {
    expect(parseAddBalanceCommand("")).toBeNull();
    expect(parseAddBalanceCommand("   ")).toBeNull();
    expect(parseAddBalanceCommand("salary upi")).toBeNull();
    expect(parseAddBalanceCommand("0 refund")).toBeNull();
    expect(parseAddBalanceCommand("-500 refund")).toBeNull();
  });

  it("parses /pocket absolute, positive delta, and negative delta arguments", () => {
    expect(parsePocketArg("25000")).toEqual({ mode: "SET", amountPaise: 2500000 });
    expect(parsePocketArg("40k")).toEqual({ mode: "SET", amountPaise: 4000000 });
    expect(parsePocketArg("+5000")).toEqual({ mode: "ADD", amountPaise: 500000 });
    expect(parsePocketArg("+1.5k")).toEqual({ mode: "ADD", amountPaise: 150000 });
    expect(parsePocketArg("-2000")).toEqual({ mode: "SUB", amountPaise: 200000 });
    expect(parsePocketArg("-₹500")).toEqual({ mode: "SUB", amountPaise: 50000 });

    expect(parsePocketArg("")).toBeNull();
    expect(parsePocketArg("abc")).toBeNull();
    expect(parsePocketArg("+0")).toBeNull();
    expect(parsePocketArg("-0")).toBeNull();
  });

  it("renders Swiss 4-zone Balance Added and Pocket Delta cards cleanly without blockquotes", () => {
    const credit: BalanceCreditRecord = {
      id: "BAL-7K9M2P4A",
      year_month: "2026-12",
      amount_paise: 500000,
      payment_method: "UPI",
      note: "Salary bonus",
      credit_date: "2026-12-13",
      is_active: 1,
      source_chat_id: "-100123",
      source_message_id: 42,
      created_at: "2026-12-13 10:00:00",
    };

    const card = renderBalanceAddedCard({
      credit,
      pocketPaise: 3000000,
      remainingPaise: 2250000,
    });
    expect(card).toContain("Pocket Money Added</b> · <code>BAL-7K9M2P4A</code>");
    expect(card).toContain("Monthly Balance");
    expect(card).toContain("+₹5,000.00");
    expect(card).toContain("Salary bonus");
    expect(card).toContain("UPI");
    expect(card).toContain("₹30,000.00");
    expect(card).toContain("₹22,500.00");
    expect(card).not.toContain("<blockquote");

    const deltaCard = renderBudgetUpdatedCard({
      yearMonth: "2026-12",
      pocketPaise: 3000000,
      spendCapPaise: 1800000,
      deltaNote: "Added +₹5,000.00 to Monthly Balance",
    });
    expect(deltaCard).toContain("Added +₹5,000.00 to Monthly Balance");
    expect(deltaCard).toContain("Monthly Balance");
    expect(deltaCard).toContain("₹30,000.00");
    expect(deltaCard).not.toContain("<blockquote");
  });
});
