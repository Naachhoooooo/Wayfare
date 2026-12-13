import { describe, expect, it } from "vitest";
import { groupIousByPerson, iouRemainingPaise, normalizePersonKey } from "../src/db/ious";
import { parseLentCommand, parseRepaidCommand } from "../src/domain/iou-parser";
import { PersonalIouRecord } from "../src/types/domain";
import {
  renderIndividualIouCard,
  renderIouClearedCard,
  renderIouPersonCard,
  renderIouRecordedCard,
  renderIouRepaymentAppliedCard,
  renderOwedListCard,
} from "../src/ui/cards";
import { iouPersonDetailKeyboard, owedPickerKeyboard } from "../src/ui/keyboards";

function makeIou(overrides: Partial<PersonalIouRecord> = {}): PersonalIouRecord {
  return {
    id: "IOU-AB12CD34",
    person_key: "jo",
    person_label: "Jo",
    amount_paise: 150000,
    paid_paise: 0,
    payment_method: "UPI",
    note: "flight tickets",
    lent_date: "2026-12-13",
    status: "OPEN",
    settled_at: null,
    created_at: "2026-12-13 10:00:00",
    ...overrides,
  };
}

describe("Personal IOU parser (/lent and /repaid)", () => {
  it("parses person-first and amount-first /lent inputs with optional method & note", () => {
    expect(parseLentCommand("Jo 1500 flight tickets")).toEqual({
      personLabel: "Jo",
      amountPaise: 150000,
      paymentMethod: "UPI",
      note: "flight tickets",
    });

    expect(parseLentCommand("@rahul 800 dinner cash")).toEqual({
      personLabel: "@rahul",
      amountPaise: 80000,
      paymentMethod: "CASH",
      note: "dinner",
    });

    expect(parseLentCommand("1.5k Maya movie tickets card")).toEqual({
      personLabel: "Maya",
      amountPaise: 150000,
      paymentMethod: "CARD",
      note: "movie tickets",
    });

    expect(parseLentCommand("Viz ₹450")).toEqual({
      personLabel: "Viz",
      amountPaise: 45000,
      paymentMethod: "UPI",
      note: "Personal loan",
    });

    expect(parseLentCommand("Jo")).toBeNull();
    expect(parseLentCommand("")).toBeNull();
  });

  it("parses /repaid by person, amount-first, full 'all', and direct IOU ID", () => {
    expect(parseRepaidCommand("Jo 500")).toEqual({
      personQuery: "Jo",
      amountPaise: 50000,
      fullClear: false,
    });

    expect(parseRepaidCommand("500 Jo")).toEqual({
      personQuery: "Jo",
      amountPaise: 50000,
      fullClear: false,
    });

    expect(parseRepaidCommand("Jo all")).toEqual({
      personQuery: "Jo",
      fullClear: true,
    });

    expect(parseRepaidCommand("iou-ab12cd34")).toEqual({
      iouId: "IOU-AB12CD34",
      fullClear: true,
    });

    expect(parseRepaidCommand("IOU-AB12CD34 500")).toEqual({
      iouId: "IOU-AB12CD34",
      amountPaise: 50000,
      fullClear: false,
    });

    expect(parseRepaidCommand("Jo")).toBeNull();
    expect(parseRepaidCommand("")).toBeNull();
  });
});

describe("Personal IOU helpers & Swiss editorial cards", () => {
  it("normalizes person keys and groups open receivables cleanly by person", () => {
    expect(normalizePersonKey("@Rahul_K ")).toBe("rahul_k");
    expect(iouRemainingPaise(makeIou({ amount_paise: 150000, paid_paise: 50000 }))).toBe(100000);

    const grouped = groupIousByPerson([
      makeIou({ id: "IOU-1", person_key: "jo", person_label: "Jo", amount_paise: 100000, paid_paise: 25000 }),
      makeIou({ id: "IOU-2", person_key: "jo", person_label: "Jo", amount_paise: 50000, paid_paise: 0 }),
      makeIou({ id: "IOU-3", person_key: "maya", person_label: "Maya", amount_paise: 200000, paid_paise: 0 }),
    ]);

    expect(grouped).toEqual([
      { personKey: "maya", personLabel: "Maya", remainingPaise: 200000, openCount: 1 },
      { personKey: "jo", personLabel: "Jo", remainingPaise: 125000, openCount: 2 },
    ]);
  });

  it("renders IOU cards cleanly with zero standard purple blockquotes and expandable >6 lists", () => {
    const sample = makeIou();
    const recorded = renderIouRecordedCard(sample);
    expect(recorded).toContain("🫴 Money Lent</b> · <code>IOU-AB12CD34</code>");
    expect(recorded).toContain("₹1,500.00");
    expect(recorded).toContain("<code>Jo</code> owes you");
    expect(recorded).not.toContain("<blockquote");

    const individual = renderIndividualIouCard(makeIou({ paid_paise: 50000 }));
    expect(individual).toContain("₹1,000.00");
    expect(individual).toContain("Principal");
    expect(individual).toContain("Repaid");
    expect(individual).not.toContain("<blockquote");

    const cleared = renderIouClearedCard({
      iou: { ...sample, status: "SETTLED", paid_paise: 150000 },
      openRemainingCount: 0,
      totalRemainingPaise: 0,
    });
    expect(cleared).toContain("IOU Repaid");
    expect(cleared).toContain("All IOUs settled — ₹0.00 outstanding.");
    expect(cleared).not.toContain("<blockquote");

    const repaid = renderIouRepaymentAppliedCard({
      personLabel: "Jo",
      appliedPaise: 50000,
      remainingForPersonPaise: 100000,
      settledCount: 0,
      iouId: sample.id,
    });
    expect(repaid).toContain("Repayment Recorded");
    expect(repaid).toContain("₹500.00");
    expect(repaid).toContain("₹1,000.00");
    expect(repaid).not.toContain("<blockquote");

    const emptyOwed = renderOwedListCard({ ious: [], page: 1, totalPages: 1 });
    expect(emptyOwed).toContain("All clear — nobody owes you money right now.");
    expect(emptyOwed).not.toContain("<blockquote");

    const shortOwed = renderOwedListCard({ ious: [sample], page: 1, totalPages: 1 });
    expect(shortOwed).toContain("Owed to You");
    expect(shortOwed).not.toContain("Open Entries");
    expect(shortOwed).not.toContain("<blockquote");

    // Deduplicated person-first view: 2 entries for Hashim appear once with (2 entries)
    const multiSamePerson = [
      makeIou({ id: "IOU-H1", person_key: "hashim", person_label: "Hashim", amount_paise: 300000, note: "Flight" }),
      makeIou({ id: "IOU-H2", person_key: "hashim", person_label: "Hashim", amount_paise: 200000, note: "Dinner" }),
    ];
    const dedupOwed = renderOwedListCard({ ious: multiSamePerson, page: 1, totalPages: 1 });
    expect(dedupOwed).toContain("Hashim");
    expect(dedupOwed).toContain("₹5,000.00");
    expect(dedupOwed).toContain("(2 entries)");
    expect(dedupOwed).not.toContain("Open Entries");

    const picker = owedPickerKeyboard({ ious: multiSamePerson, page: 1 });
    expect(picker.markup.inline_keyboard[0]).toHaveLength(1);
    expect(picker.markup.inline_keyboard[0][0].text).toBe("Hashim · ₹5k");

    const personCard = renderIouPersonCard({ personLabel: "Hashim", ious: multiSamePerson });
    expect(personCard).toContain("Owed by Hashim");
    expect(personCard).toContain("₹5,000.00");
    expect(personCard).toContain("Flight");
    expect(personCard).toContain("Dinner");

    const personKb = iouPersonDetailKeyboard({ personKey: "hashim", ious: multiSamePerson, page: 1 });
    expect(personKb.inline_keyboard[0][0].text).toBe("Mark All Repaid · ₹5,000.00");

    const manyIous = Array.from({ length: 11 }, (_, i) =>
      makeIou({ id: `IOU-000000${String(i + 1).padStart(2, "0")}`, person_key: `p${i + 1}`, person_label: `Person${i + 1}` })
    );
    const longOwed = renderOwedListCard({ ious: manyIous, page: 1, totalPages: 2 });
    expect(longOwed).toContain("<blockquote expandable>");
    expect(longOwed).not.toContain("<blockquote>");
  });
});
