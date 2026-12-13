import { describe, expect, it } from "vitest";
import { buildShareableTripReport } from "../src/domain/report";
import { ParticipantRecord, SettlementRecord } from "../src/types/domain";
import { InlineKeyboardMarkup } from "../src/types/telegram";
import {
  renderCollabPendingAck,
  renderDepositCard,
  renderMirrorModeNotice,
  renderMirrorPairingCard,
  renderMonthlyDashboardCard,
  renderMonthlyDigestCard,
  renderPoolStatusCard,
  renderTopicOnboardingCard,
  renderTripExpenseSlip,
  renderWipeConfirmCard,
  renderWipedEventCard,
} from "../src/ui/cards";
import { escapeHTML, previousYearMonth } from "../src/ui/html";
import {
  auditRestoreKeyboard,
  categoryPickerKeyboard,
  confirmKeyboard,
  dashboardKeyboard,
  depositOwnerKeyboard,
  expenseShortfallKeyboard,
  mirrorActiveKeyboard,
  mirrorPairingKeyboard,
  payerPickerKeyboard,
  periodSummaryKeyboard,
  personalSlipKeyboard,
  poolStatusKeyboard,
  receiptVerifyKeyboard,
  settlementOverviewKeyboard,
  shortfallMemberPickerKeyboard,
  splitDetailClearedKeyboard,
  splitDetailUnpaidKeyboard,
  splitReminderKeyboard,
  swapOwnerKeyboard,
  swapShortfallKeyboard,
  toneSelectorKeyboard,
  topicClosedKeyboard,
  topicOnboardingKeyboard,
  tripReportKeyboard,
  tripSlipMirrorKeyboard,
  tripSlipOwnerKeyboard,
  undoWipeKeyboard,
} from "../src/ui/keyboards";

function assertAllCallbackDataWithin64Bytes(markup: InlineKeyboardMarkup) {
  for (const row of markup.inline_keyboard) {
    for (const btn of row) {
      if (btn.callback_data) {
        const len = new TextEncoder().encode(btn.callback_data).length;
        expect(len, `callback_data "${btn.callback_data}" exceeded 64B`).toBeLessThanOrEqual(64);
      }
    }
  }
}

function assertStrictlyVerticalWhen3Or4(markup: InlineKeyboardMarkup, label: string) {
  const totalButtons = markup.inline_keyboard.reduce((sum, row) => sum + row.length, 0);
  if (totalButtons === 3 || totalButtons === 4) {
    for (const row of markup.inline_keyboard) {
      expect(row.length, `${label} (${totalButtons} buttons) must stack vertically`).toBe(1);
    }
  }
}

const sampleTransfer: SettlementRecord = {
  id: "SET-77B2D4M9",
  event_id: 9999,
  event_tag: "#Goa2026",
  from_participant_id: 2,
  from_label: "Viz",
  to_participant_id: 1,
  to_label: "@nachoo",
  amount_paise: 240000,
  status: "OPEN",
  ledger_version: 5,
  settled_at: null,
  created_at: "2026-11-24 00:00:00",
};

const sampleMembers: ParticipantRecord[] = [
  { id: 1, event_id: 9999, kind: "USER", user_id: 10, display_name: "@nachoo", alias: "nachoo", is_active: 1, mute_reminders: 0, last_reminded_at: null },
  { id: 2, event_id: 9999, kind: "VIRTUAL", user_id: null, display_name: "Jo", alias: "jo", is_active: 1, mute_reminders: 0, last_reminded_at: null },
  { id: 3, event_id: 9999, kind: "VIRTUAL", user_id: null, display_name: "Viz", alias: "viz", is_active: 1, mute_reminders: 0, last_reminded_at: null },
];

describe("Telegram 64-byte callback_data limit, layout policy & HTML escaping", () => {
  it("enforces <= 64 UTF-8 bytes and vertical 3-4 button rule across all keyboard builders", () => {
    const sampleTx = "TX-84K2A9P3";
    const sampleSet = "SET-77B2D4M9";
    const sampleMir = "MIR-8K2M9P3A";
    const sampleAct = "ACT-99Z8Y7X6";

    const boards: [string, InlineKeyboardMarkup][] = [
      ["dashboardKeyboard", dashboardKeyboard(3)],
      ["periodSummaryKeyboard", periodSummaryKeyboard()],
      ["personalSlipKeyboard(3)", personalSlipKeyboard(sampleTx, "UPI")],
      ["personalSlipKeyboard(4)", personalSlipKeyboard(sampleTx, "UPI", "https://t.me/c/123456789/99")],
      ["tripSlipOwnerKeyboard(4)", tripSlipOwnerKeyboard({ txId: sampleTx, payerLabel: "Jo", paymentSource: "KITTY", paymentMethod: "UPI" })],
      ["tripSlipOwnerKeyboard(5)", tripSlipOwnerKeyboard({ txId: sampleTx, payerLabel: "Jo", paymentSource: "PERSONAL", paymentMethod: "UPI" })],
      ["tripSlipOwnerKeyboard(pending)", tripSlipOwnerKeyboard({ txId: sampleTx, payerLabel: "Jo", paymentSource: "KITTY", paymentMethod: "CASH", pendingApproval: true })],
      ["tripSlipMirrorKeyboard", tripSlipMirrorKeyboard({ txId: sampleTx, hasReceipt: true })],
      ["categoryPickerKeyboard", categoryPickerKeyboard(sampleTx)],
      ["payerPickerKeyboard(3)", payerPickerKeyboard(sampleTx, sampleMembers)],
      ["shortfallMemberPickerKeyboard(3)", shortfallMemberPickerKeyboard(sampleAct, sampleMembers, false)],
      ["depositOwnerKeyboard", depositOwnerKeyboard("DEP-48A2C9K1", "UPI")],
      ["swapOwnerKeyboard", swapOwnerKeyboard("SWP-72K9M4B1")],
      ["auditRestoreKeyboard", auditRestoreKeyboard("TX", sampleTx)],
      ["expenseShortfallKeyboard", expenseShortfallKeyboard({ token: sampleAct, shortfallPaise: 50000, custodianId: 999, custodianName: "@nachoo" })],
      ["swapShortfallKeyboard", swapShortfallKeyboard(sampleAct, 50000, "UPI")],
      ["confirmKeyboard", confirmKeyboard(sampleAct, "Confirm Archive")],
      ["undoWipeKeyboard", undoWipeKeyboard(9999)],
      ["poolStatusKeyboard", poolStatusKeyboard(9999)],
      ["settlementOverviewKeyboard(0)", settlementOverviewKeyboard(9999, [])],
      ["settlementOverviewKeyboard(1)", settlementOverviewKeyboard(9999, [sampleTransfer])],
      ["settlementOverviewKeyboard(2)", settlementOverviewKeyboard(9999, [sampleTransfer, { ...sampleTransfer, id: "SET-88C3E5N1" }])],
      ["splitDetailUnpaidKeyboard", splitDetailUnpaidKeyboard({ settlementId: sampleSet, eventId: 9999, amountPaise: 240000, isOwnerContext: true })],
      ["splitDetailClearedKeyboard", splitDetailClearedKeyboard({ settlementId: sampleSet, eventId: 9999, includeBack: true, isOwnerContext: true })],
      ["tripReportKeyboard", tripReportKeyboard(9999, true)],
      ["mirrorPairingKeyboard", mirrorPairingKeyboard({ token: sampleMir, mode: "READ_ONLY", botUsername: "wayfare_test_bot" })],
      ["mirrorActiveKeyboard", mirrorActiveKeyboard(9999, "COLLAB")],
      ["receiptVerifyKeyboard", receiptVerifyKeyboard(sampleAct)],
      ["topicOnboardingKeyboard", topicOnboardingKeyboard(42, 9999)],
      ["topicClosedKeyboard", topicClosedKeyboard(9999)],
      ["toneSelectorKeyboard", toneSelectorKeyboard("MINIMAL")],
      ["splitReminderKeyboard", splitReminderKeyboard(sampleSet, 9999, "#Goa2026", 240000)],
    ];

    for (const [name, board] of boards) {
      assertAllCallbackDataWithin64Bytes(board);
      assertStrictlyVerticalWhen3Or4(board, name);
    }
  });

  it("keeps 2 short non-destructive pairs horizontal and long/destructive pairs vertical", () => {
    expect(depositOwnerKeyboard("DEP-48A2C9K1", "UPI").inline_keyboard).toHaveLength(1);
    expect(depositOwnerKeyboard("DEP-48A2C9K1", "UPI").inline_keyboard[0]).toHaveLength(2);

    expect(tripSlipMirrorKeyboard({ txId: "TX-84K2A9P3", hasReceipt: true }).inline_keyboard).toHaveLength(1);
    expect(splitDetailClearedKeyboard({ settlementId: "SET-1", eventId: 1, includeBack: true, isOwnerContext: true }).inline_keyboard).toHaveLength(1);

    expect(confirmKeyboard("ACT-1", "Confirm Archive").inline_keyboard).toHaveLength(2);
    expect(receiptVerifyKeyboard("ACT-1").inline_keyboard).toHaveLength(2);
    expect(swapShortfallKeyboard("ACT-1", 50000, "UPI").inline_keyboard).toHaveLength(2);
    expect(topicClosedKeyboard(1).inline_keyboard).toHaveLength(2);
  });

  it("escapes HTML special characters including double quotes", () => {
    expect(escapeHTML(`<a href="x">&test</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;test&lt;/a&gt;");
  });

  it("computes previousYearMonth safely across January rollover", () => {
    expect(previousYearMonth("2026-01")).toBe("2025-12");
    expect(previousYearMonth("2026-11")).toBe("2026-10");
  });
});

describe("Wayfare v3.1 Cards: percentages, structured wipe confirmations & Event terminology", () => {
  it("renders category percentages on both Monthly Digest and live Monthly Dashboard", () => {
    const digest = renderMonthlyDigestCard({
      yearMonth: "2026-11",
      pocketPaise: 3000000,
      personalPaise: 800000,
      eventSharePaise: 200000,
      txCount: 14,
      categories: [
        { category: "Food", total_paise: 500000, tx_count: 8 },
        { category: "Transport", total_paise: 300000, tx_count: 4 },
      ],
      aiAudit: "Food took half your spend.",
    });
    expect(digest).toContain("Food</b> — <code>₹5,000.00</code> (50% · 8 tx)");
    expect(digest).toContain("Transport</b> — <code>₹3,000.00</code> (30% · 4 tx)");
    expect(digest).toContain("Your Event Shares:");
    expect(digest).not.toMatch(/Trip/i);

    const dash = renderMonthlyDashboardCard({
      yearMonth: "2026-11",
      pocketPaise: 3000000,
      spendCapPaise: 2000000,
      personalPaise: 800000,
      personalCount: 10,
      tripSharePaise: 200000,
      activeTripsCount: 2,
      daysLeft: 10,
      topCategories: [
        { category: "Food", spent_paise: 500000, cap_paise: 600000 },
        { category: "Transport", spent_paise: 300000, cap_paise: null },
      ],
    });
    expect(dash).toContain("Event Shares:");
    expect(dash).toContain("2 active events");
    expect(dash).toContain("Food</b> — <code>₹5,000.00</code> (50%) · 83% of <code>₹6,000.00</code> cap");
    expect(dash).toContain("Transport</b> — <code>₹3,000.00</code> (30%)");
    expect(dash).not.toMatch(/Trip/i);
  });

  it("renders structured Soft Archive and Permanent Purge confirmation cards", () => {
    const soft = renderWipeConfirmCard(
      "#Goa2026",
      { txCount: 24, txTotalPaise: 1520000, depositCount: 3, swapCount: 0, settlementCount: 1 },
      false
    );
    expect(soft).toContain("Confirm Archive");
    expect(soft).toContain("24 Expense Records");
    expect(soft).toContain("3 Deposits");
    expect(soft).toContain("1 Settlement");
    expect(soft).toContain("₹15,200.00");
    expect(soft).toContain("Reversible Anytime");
    expect(soft).toContain("Expires in 60 Seconds");
    expect(soft).not.toMatch(/Trip/i);

    const hard = renderWipeConfirmCard(
      "#Goa2026",
      { txCount: 24, txTotalPaise: 1245000, depositCount: 3, swapCount: 2, settlementCount: 2 },
      true
    );
    expect(hard).toContain("Confirm Permanent Purge");
    expect(hard).toContain("24 Expense Records");
    expect(hard).toContain("3 Deposits");
    expect(hard).toContain("2 Swaps");
    expect(hard).toContain("2 Settlements");
    expect(hard).toContain("₹12,450.00");
    expect(hard).toContain("Impossible");
    expect(hard).toContain("This action cannot be undone.");
    expect(hard).toContain("Expires in 60 Seconds");
  });

  it("uses Event, Event Group, Event Member, and Event Manager across user-facing cards and reports", () => {
    const cards = [
      renderTopicOnboardingCard({
        tag: "#Goa2026",
        custodianName: "@nachoo",
        memberNames: ["@nachoo", "Jo"],
        targetBudgetPaise: 2000000,
        tone: "MINIMAL",
      }),
      renderDepositCard({
        depId: "DEP-1",
        eventTag: "#Goa2026",
        depositorLabel: "Jo",
        custodianName: "@nachoo",
        paymentMethod: "UPI",
        amountPaise: 500000,
        upiLeft: 500000,
        cashLeft: 0,
      }),
      renderPoolStatusCard({
        eventId: 1,
        tag: "#Goa2026",
        targetBudget: 2000000,
        totalSpent: 500000,
        totalDeposited: 500000,
        depositedUpi: 500000,
        depositedCash: 0,
        kittySpent: 200000,
        kittySpentUpi: 200000,
        kittySpentCash: 0,
        upiLeft: 300000,
        cashLeft: 0,
        remainingLiquidity: 300000,
        custodianName: "@nachoo",
        memberNames: ["@nachoo", "Jo"],
        ledgerVersion: 1,
      }),
      renderTripExpenseSlip({
        txId: "TX-1",
        amountPaise: 120000,
        category: "Food",
        description: "Dinner",
        payerLabel: "Jo",
        eventTag: "#Goa2026",
        paymentSource: "KITTY",
        paymentMethod: "UPI",
        splitAmountsPaise: [60000, 60000],
        hasReceipt: false,
      }),
      renderCollabPendingAck({ txId: "TX-2", amountPaise: 50000, description: "Cab", submitterLabel: "Jo" }),
      renderMirrorPairingCard({ eventTag: "#Goa2026", token: "MIR-1", mode: "COLLAB" }),
      renderMirrorModeNotice("#Goa2026", "COLLAB"),
      renderWipedEventCard("#Goa2026"),
      buildShareableTripReport({
        summary: {
          eventId: 1,
          tag: "#Goa2026",
          targetBudget: 2000000,
          totalSpent: 500000,
          totalDeposited: 500000,
          depositedUpi: 500000,
          depositedCash: 0,
          kittySpent: 200000,
          kittySpentUpi: 200000,
          kittySpentCash: 0,
          upiLeft: 300000,
          cashLeft: 0,
          remainingLiquidity: 300000,
          custodianName: "@nachoo",
          memberNames: ["@nachoo", "Jo"],
          ledgerVersion: 1,
        },
        categories: [{ category: "Food", total_paise: 500000 }],
        members: [],
        transfers: [],
        parityDeltaPaise: 0,
      }),
    ];

    for (const c of cards) {
      expect(c).not.toMatch(/\b(trip|trips|custodian|by admin|admin confirmation|admin verifies)\b/i);
    }

    expect(cards[0]).toContain("Event Manager");
    expect(cards[0]).toContain("Event Members");
    expect(cards[4]).toContain("Event Manager");
    expect(cards[5]).toContain("Event Manager");
    expect(cards[8]).toContain("EVENT SUMMARY — #Goa2026");

    expect(dashboardKeyboard(2).inline_keyboard[2][0].text).toBe("Active Events (2)");
    expect(undoWipeKeyboard(1).inline_keyboard[0][0].text).toBe("Restore Event");
    expect(tripReportKeyboard(1, true).inline_keyboard[0][0].text).toBe("Export Event CSV");
    expect(topicOnboardingKeyboard(1, 1).inline_keyboard[1][0].text).toBe("Event Status");
  });
});
