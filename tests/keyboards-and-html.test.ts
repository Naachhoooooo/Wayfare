import { describe, expect, it } from "vitest";
import { buildShareableTripReport } from "../src/domain/report";
import { ParticipantRecord, SettlementRecord } from "../src/types/domain";
import { InlineKeyboardMarkup } from "../src/types/telegram";
import {
  renderCapAppliedCard,
  renderCapConfirmCard,
  renderCollabPendingAck,
  renderDepositCard,
  renderEventGroupSettlementCard,
  renderHelpCard,
  renderIndividualSettlementCard,
  renderKittySwapCard,
  renderLowKittyAlertCard,
  renderMembersPanelCard,
  renderMirrorModeNotice,
  renderMirrorPairingCard,
  renderMirrorTestCard,
  renderMonthlyDashboardCard,
  renderMonthlyDigestCard,
  renderPoolStatusCard,
  renderRetroSplitPromptCard,
  renderSettlementOverviewCard,
  renderSplitReminderCard,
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
  individualSettlementKeyboard,
  membersPanelKeyboard,
  mirrorActiveKeyboard,
  mirrorPairingKeyboard,
  payerPickerKeyboard,
  periodSummaryKeyboard,
  personalSlipKeyboard,
  poolStatusKeyboard,
  receiptVerifyKeyboard,
  retroSplitKeyboard,
  settlementOverviewKeyboard,
  shortfallMemberPickerKeyboard,
  splitDetailClearedKeyboard,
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

function allButtonLabels(markup: InlineKeyboardMarkup): string[] {
  return markup.inline_keyboard.flat().map((b) => b.text);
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
  is_muted: 0,
  settled_at: null,
  created_at: "2026-11-24 00:00:00",
};

const sampleMembers: ParticipantRecord[] = [
  { id: 1, event_id: 9999, kind: "USER", user_id: 10, display_name: "@nachoo", alias: "nachoo", is_active: 1, mute_reminders: 0, last_reminded_at: null },
  { id: 2, event_id: 9999, kind: "VIRTUAL", user_id: null, display_name: "Jo", alias: "jo", is_active: 1, mute_reminders: 0, last_reminded_at: null },
  { id: 3, event_id: 9999, kind: "VIRTUAL", user_id: null, display_name: "Viz", alias: "viz", is_active: 1, mute_reminders: 0, last_reminded_at: null },
];

describe("Telegram 64-byte callback_data limit, layout policy & HTML escaping", () => {
  it("enforces <= 64 UTF-8 bytes, vertical 3-4 button rule, and zero Mute All across all keyboard builders", () => {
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
      ["membersPanelKeyboard", membersPanelKeyboard(9999)],
      ["retroSplitKeyboard", retroSplitKeyboard(sampleAct)],
      ["shortfallMemberPickerKeyboard(3)", shortfallMemberPickerKeyboard(sampleAct, sampleMembers, false)],
      ["depositOwnerKeyboard", depositOwnerKeyboard("DEP-48A2C9K1", "UPI")],
      ["swapOwnerKeyboard", swapOwnerKeyboard("SWP-72K9M4B1")],
      ["auditRestoreKeyboard", auditRestoreKeyboard("TX", sampleTx)],
      ["expenseShortfallKeyboard", expenseShortfallKeyboard({ token: sampleAct, shortfallPaise: 50000, custodianId: 999, custodianName: "@nachoo" })],
      ["swapShortfallKeyboard", swapShortfallKeyboard(sampleAct, 50000, "UPI")],
      ["confirmKeyboard", confirmKeyboard(sampleAct, "Confirm Archive")],
      ["undoWipeKeyboard", undoWipeKeyboard(9999)],
      ["poolStatusKeyboard", poolStatusKeyboard(9999)],
      ["settlementOverviewKeyboard(0)", settlementOverviewKeyboard(9999, false, true)],
      ["settlementOverviewKeyboard(owner,open)", settlementOverviewKeyboard(9999, true, true)],
      ["settlementOverviewKeyboard(group,open)", settlementOverviewKeyboard(9999, true, false)],
      ["individualSettlementKeyboard(unmuted)", individualSettlementKeyboard({ settlementId: sampleSet, amountPaise: 240000, isMuted: false })],
      ["individualSettlementKeyboard(muted)", individualSettlementKeyboard({ settlementId: sampleSet, amountPaise: 240000, isMuted: true })],
      ["splitDetailClearedKeyboard", splitDetailClearedKeyboard({ settlementId: sampleSet, eventId: 9999, includeBack: true, isOwnerContext: true })],
      ["tripReportKeyboard", tripReportKeyboard(9999, true)],
      ["mirrorPairingKeyboard", mirrorPairingKeyboard({ token: sampleMir, mode: "READ_ONLY", botUsername: "wayfare_test_bot" })],
      ["mirrorActiveKeyboard", mirrorActiveKeyboard(9999, "COLLAB")],
      ["receiptVerifyKeyboard", receiptVerifyKeyboard(sampleAct)],
      ["topicOnboardingKeyboard", topicOnboardingKeyboard(42, 9999)],
      ["topicClosedKeyboard", topicClosedKeyboard(9999)],
      ["toneSelectorKeyboard", toneSelectorKeyboard("MINIMAL")],
      ["splitReminderKeyboard(unmuted)", splitReminderKeyboard(sampleSet, 240000, false)],
      ["splitReminderKeyboard(muted)", splitReminderKeyboard(sampleSet, 240000, true)],
    ];

    for (const [name, board] of boards) {
      assertAllCallbackDataWithin64Bytes(board);
      assertStrictlyVerticalWhen3Or4(board, name);
      for (const label of allButtonLabels(board)) {
        expect(label, `${name} must not have Mute All`).not.toMatch(/mute all/i);
        expect(label, `${name} must not use Cap/Kitty`).not.toMatch(/\b(cap|kitty)\b/i);
      }
    }
  });

  it("keeps 2 short non-destructive pairs horizontal and long/destructive pairs vertical", () => {
    expect(depositOwnerKeyboard("DEP-48A2C9K1", "UPI").inline_keyboard).toHaveLength(1);
    expect(depositOwnerKeyboard("DEP-48A2C9K1", "UPI").inline_keyboard[0]).toHaveLength(2);

    expect(tripSlipMirrorKeyboard({ txId: "TX-84K2A9P3", hasReceipt: true }).inline_keyboard).toHaveLength(1);
    expect(splitDetailClearedKeyboard({ settlementId: "SET-1", eventId: 1, includeBack: true, isOwnerContext: true }).inline_keyboard).toHaveLength(1);

    expect(confirmKeyboard("ACT-1", "Confirm Archive").inline_keyboard).toHaveLength(2);
    expect(receiptVerifyKeyboard("ACT-1").inline_keyboard).toHaveLength(2);
    expect(retroSplitKeyboard("ACT-1").inline_keyboard).toHaveLength(2);
    expect(swapShortfallKeyboard("ACT-1", 50000, "UPI").inline_keyboard).toHaveLength(2);
    expect(topicClosedKeyboard(1).inline_keyboard).toHaveLength(2);
    expect(splitReminderKeyboard("SET-1", 240000, false).inline_keyboard).toHaveLength(2);
  });

  it("escapes HTML special characters including double quotes", () => {
    expect(escapeHTML(`<a href="x">&test</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;test&lt;/a&gt;");
  });

  it("computes previousYearMonth safely across January rollover", () => {
    expect(previousYearMonth("2026-01")).toBe("2025-12");
    expect(previousYearMonth("2026-11")).toBe("2026-10");
  });
});

describe("Wayfare v3.2 Cards: Members, Settlements, Mirror Test, Budget & Pool Terminology", () => {
  it("renders the /members panel with exact roster format, commands block, and single Refresh button", () => {
    const card = renderMembersPanelCard({
      eventTag: "#Goa2026",
      members: sampleMembers,
      eventManagerParticipantId: 1,
    });
    expect(card).toContain("Event Members</b> · <code>#Goa2026</code>");
    expect(card).toContain("Active Members (3)");
    expect(card).toContain("@nachoo (Event Manager · Linked)");
    expect(card).toContain("Jo (Virtual · jo)");
    expect(card).toContain("Viz (Virtual · viz)");
    expect(card).toContain("/member add Name1, Name2");
    expect(card).toContain("/member remove &lt;username/alias&gt;");
    expect(card).toContain("/member merge &lt;username/alias&gt; &lt;@username/telegram-id&gt;");

    const kb = membersPanelKeyboard(9999);
    expect(kb.inline_keyboard).toHaveLength(1);
    expect(kb.inline_keyboard[0]).toHaveLength(1);
    expect(kb.inline_keyboard[0][0].text).toBe("Refresh");
  });

  it("renders retroactive split prompt for newly added event members", () => {
    const prompt = renderRetroSplitPromptCard({
      eventTag: "#Goa2026",
      addedNames: ["Prince"],
      expenseCount: 4,
      expenseTotalPaise: 800000,
    });
    expect(prompt).toContain("Include in Previous Expenses?");
    expect(prompt).toContain("4 Full-Group Expenses");
    expect(prompt).toContain("₹8,000.00");
    expect(prompt).toContain("Custom partial splits");
  });

  it("renders redesigned Settlement Summary, individual per-transfer card, and Event Group card", () => {
    const summary = renderSettlementOverviewCard({
      eventTag: "#Goa2026",
      totalSpendPaise: 100000,
      memberLabels: ["@nachoo", "Jo", "Viz"],
      transfers: [sampleTransfer],
      parityDeltaPaise: 1,
      parityAllowed: true,
      tone: "MINIMAL",
    });
    expect(summary).toContain("Pending Transfers");
    expect(summary).toContain("Viz</code> → <code>@nachoo");
    expect(summary).toContain("₹0.01 (Rounding Allowed)");
    expect(summary).toContain("Send Settlement Cards");

    const overviewKb = settlementOverviewKeyboard(9999, true, true);
    expect(allButtonLabels(overviewKb)).toEqual([
      "Send Settlement Cards",
      "Shareable Report",
      "Refresh",
      "← Back",
    ]);

    const indivCard = renderIndividualSettlementCard(sampleTransfer);
    expect(indivCard).toContain("Settlement</b> · <code>SET-77B2D4M9</code>");
    expect(indivCard).toContain("Viz</code> → <code>@nachoo");

    const indivKb = individualSettlementKeyboard({
      settlementId: sampleTransfer.id,
      amountPaise: sampleTransfer.amount_paise,
      isMuted: false,
    });
    expect(allButtonLabels(indivKb)).toEqual([
      "Mark Paid · ₹2,400.00",
      "Send to Event Group",
      "Mute",
    ]);

    const groupCard = renderEventGroupSettlementCard(sampleTransfer);
    expect(groupCard).toContain("Settlement Due</b> · <code>#Goa2026</code>");
    expect(groupCard).toContain("owes");
    expect(groupCard).toContain("Event Manager");
  });

  it("includes Test Connection in /mirror active panel and renders diagnostic card", () => {
    const labels = allButtonLabels(mirrorActiveKeyboard(9999, "COLLAB"));
    expect(labels).toEqual([
      "Mode: Collab ↻",
      "Post Live Summary",
      "Test Connection",
      "Unlink & Leave Group",
    ]);

    const testCard = renderMirrorTestCard("#Goa2026", {
      id: 1,
      event_id: 9999,
      mirror_chat_id: "-100123",
      mirror_title: "Goa Gang",
      mode: "COLLAB",
      is_active: 1,
      last_notice_msg_id: null,
      last_notice_at: null,
    });
    expect(testCard).toContain("Wayfare Connection Test");
    expect(testCard).toContain("Connected &amp; Ready");
  });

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
    expect(dash).toContain("Food</b> — <code>₹5,000.00</code> (50%) · 83% of <code>₹6,000.00</code> budget");
    expect(dash).toContain("Transport</b> — <code>₹3,000.00</code> (30%)");
    expect(dash).not.toMatch(/\b(trip|cap|kitty)\b/i);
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

  it("uses Event, Event Manager, Budget, and Pool consistently (zero legacy Trip/Custodian/Cap/Kitty copy)", () => {
    const sampleSummary = {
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
    };

    const cards = [
      renderHelpCard(),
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
      renderKittySwapCard({
        swapId: "SWP-1",
        eventTag: "#Goa2026",
        fromMethod: "UPI",
        toMethod: "CASH",
        amountPaise: 100000,
        upiLeft: 200000,
        cashLeft: 100000,
      }),
      renderCapConfirmCard("#Goa2026", 1000000, 1500000),
      renderCapAppliedCard({ adjId: "ADJ-1", eventTag: "#Goa2026", deltaPaise: 500000, prevCap: 1000000, newCap: 1500000 }),
      renderPoolStatusCard(sampleSummary),
      renderLowKittyAlertCard(sampleSummary),
      renderSplitReminderCard({
        settlementId: "SET-1",
        eventTag: "#Goa2026",
        debtorLabel: "Jo",
        creditorLabel: "@nachoo",
        amountPaise: 50000,
        createdAt: "2026-11-24 00:00:00",
        tone: "MINIMAL",
        isMuted: true,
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
        summary: sampleSummary,
        categories: [{ category: "Food", total_paise: 500000 }],
        members: [],
        transfers: [],
        parityDeltaPaise: 0,
        parityAllowed: true,
      }),
    ];

    for (const c of cards) {
      expect(c).not.toMatch(/\b(trip|trips|custodian|cap|kitty|inflate|by admin|admin confirmation|admin verifies)\b/i);
    }

    expect(cards[0]).not.toMatch(/\/cap|\/inflate|\/kitty|#kitty/i);
    expect(cards[0]).toContain("/pool");
    expect(cards[0]).toContain("/budget");
    expect(cards[14]).toContain("EVENT SUMMARY — #Goa2026");

    expect(dashboardKeyboard(2).inline_keyboard[2][0].text).toBe("Active Events (2)");
    expect(undoWipeKeyboard(1).inline_keyboard[0][0].text).toBe("Restore Event");
    expect(tripReportKeyboard(1, true).inline_keyboard[0][0].text).toBe("Export Event CSV");
    expect(topicOnboardingKeyboard(1, 1).inline_keyboard[0][0].text).toBe("Set ₹10k Budget");
  });
});
