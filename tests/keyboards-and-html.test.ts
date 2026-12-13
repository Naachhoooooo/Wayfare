import { describe, expect, it } from "vitest";
import { EVENT_GROUP_BOT_COMMANDS, OWNER_BOT_COMMANDS } from "../src/config/commands";
import { CB } from "../src/config/constants";
import { buildShareableTripReport } from "../src/domain/report";
import { EventRecord, ParticipantRecord, PersonalIouRecord, SettlementRecord, UnmappedGroupMember } from "../src/types/domain";
import { InlineKeyboardMarkup } from "../src/types/telegram";
import {
  renderActiveEventsCard,
  renderBudgetUndoneCard,
  renderCapAppliedCard,
  renderCapConfirmCard,
  renderCollabPendingAck,
  renderConfigReadyCard,
  renderCsvExportCaption,
  renderDepositCard,
  renderHelpCard,
  renderHelpQuickCard,
  renderIndividualSettlementCard,
  renderIouRepaymentUndoneCard,
  renderKittySwapCard,
  renderLowKittyAlertCard,
  renderMainMenuCard,
  renderMembersPanelCard,
  renderMirrorModeNotice,
  renderMirrorPairingCard,
  renderMirrorTestCard,
  renderMonthlyDashboardCard,
  renderMonthlyDigestCard,
  renderPeriodSummaryCard,
  renderPoolStatusCard,
  renderRetroSplitPromptCard,
  renderSettingsHubCard,
  renderSettlementOverviewCard,
  renderSettlementsListCard,
  renderSetupGuideCard,
  renderSplitDetailClearedCard,
  renderSplitReminderCard,
  renderStartCard,
  renderTopicOnboardingCard,
  renderTripExpenseSlip,
  renderWipeConfirmCard,
  renderWipedEventCard,
} from "../src/ui/cards";
import {
  escapeHTML,
  previousYearMonth,
  progressBar,
  SWISS_TABLE_WIDTH,
  swissCategoryTable,
  swissTable,
} from "../src/ui/html";
import {
  activeEventsKeyboard,
  auditRestoreKeyboard,
  budgetUndoKeyboard,
  categoryPickerKeyboard,
  configFailedKeyboard,
  configReadyKeyboard,
  confirmKeyboard,
  dashboardKeyboard,
  depositOwnerKeyboard,
  expenseShortfallKeyboard,
  helpFullKeyboard,
  helpQuickKeyboard,
  individualIouKeyboard,
  individualSettlementKeyboard,
  iouClearedKeyboard,
  iouRecordedKeyboard,
  iouRepaymentUndoKeyboard,
  mainMenuKeyboard,
  membersPanelKeyboard,
  mirrorActiveKeyboard,
  mirrorPairingKeyboard,
  owedPickerKeyboard,
  payerPickerKeyboard,
  periodSummaryKeyboard,
  personalSlipKeyboard,
  poolStatusKeyboard,
  receiptVerifyKeyboard,
  retroSplitKeyboard,
  settingsHubKeyboard,
  settlementOverviewKeyboard,
  settlementsPickerKeyboard,
  setupGuideKeyboard,
  shortfallMemberPickerKeyboard,
  splitDetailClearedKeyboard,
  splitReminderKeyboard,
  startActiveKeyboard,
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

    const sampleEvents: EventRecord[] = [
      { id: 101, tag: "#Goa2026", name: "Goa2026", thread_id: 11, custodian_participant_id: 1, target_budget_paise: 5000000, ledger_version: 2, status: "ACTIVE", last_kitty_alert_at: null },
      { id: 102, tag: "#FridayDinner", name: "FridayDinner", thread_id: 12, custodian_participant_id: 1, target_budget_paise: 0, ledger_version: 1, status: "ACTIVE", last_kitty_alert_at: null },
      { id: 103, tag: "#Coorg2026", name: "Coorg2026", thread_id: 13, custodian_participant_id: 1, target_budget_paise: 1500000, ledger_version: 1, status: "ACTIVE", last_kitty_alert_at: null },
    ];

    const boards: [string, InlineKeyboardMarkup][] = [
      ["startActiveKeyboard", startActiveKeyboard()],
      ["dashboardKeyboard", dashboardKeyboard(3)],
      ["activeEventsKeyboard(3)", activeEventsKeyboard(sampleEvents)],
      ["periodSummaryKeyboard", periodSummaryKeyboard()],
      ["personalSlipKeyboard(3)", personalSlipKeyboard(sampleTx, "UPI")],
      ["personalSlipKeyboard(4)", personalSlipKeyboard(sampleTx, "UPI", "https://t.me/c/123456789/99")],
      ["tripSlipOwnerKeyboard(4)", tripSlipOwnerKeyboard({ txId: sampleTx, payerLabel: "Jo", paymentSource: "KITTY", paymentMethod: "UPI" })],
      ["tripSlipOwnerKeyboard(5)", tripSlipOwnerKeyboard({ txId: sampleTx, payerLabel: "Jo", paymentSource: "PERSONAL", paymentMethod: "UPI" })],
      ["tripSlipOwnerKeyboard(pending)", tripSlipOwnerKeyboard({ txId: sampleTx, payerLabel: "Jo", paymentSource: "KITTY", paymentMethod: "CASH", pendingApproval: true })],
      ["tripSlipMirrorKeyboard", tripSlipMirrorKeyboard({ txId: sampleTx, hasReceipt: true })],
      ["categoryPickerKeyboard", categoryPickerKeyboard(sampleTx)],
      ["payerPickerKeyboard(3)", payerPickerKeyboard(sampleTx, sampleMembers)],
      ["membersPanelKeyboard(direct)", membersPanelKeyboard(9999, false)],
      ["membersPanelKeyboard(fromPool)", membersPanelKeyboard(9999, true)],
      ["retroSplitKeyboard", retroSplitKeyboard(sampleAct)],
      ["shortfallMemberPickerKeyboard(3)", shortfallMemberPickerKeyboard(sampleAct, sampleMembers, false)],
      ["depositOwnerKeyboard", depositOwnerKeyboard("DEP-48A2C9K1", "UPI")],
      ["swapOwnerKeyboard", swapOwnerKeyboard("SWP-72K9M4B1")],
      ["auditRestoreKeyboard(TX)", auditRestoreKeyboard("TX", sampleTx)],
      ["auditRestoreKeyboard(IOU)", auditRestoreKeyboard("IOU", "IOU-AB12CD34")],
      ["expenseShortfallKeyboard", expenseShortfallKeyboard({ token: sampleAct, shortfallPaise: 50000, custodianId: 999, custodianName: "@nachoo" })],
      ["swapShortfallKeyboard", swapShortfallKeyboard(sampleAct, 50000, "UPI")],
      ["confirmKeyboard", confirmKeyboard(sampleAct, "Confirm Archive")],
      ["undoWipeKeyboard", undoWipeKeyboard(9999)],
      ["poolStatusKeyboard(owner)", poolStatusKeyboard(9999, true)],
      ["poolStatusKeyboard(group)", poolStatusKeyboard(9999, false)],
      ["settlementOverviewKeyboard(0)", settlementOverviewKeyboard(9999, false, true)],
      ["settlementOverviewKeyboard(owner,open)", settlementOverviewKeyboard(9999, true, true)],
      ["settlementOverviewKeyboard(group,open)", settlementOverviewKeyboard(9999, true, false)],
      ["settlementsPickerKeyboard(1)", settlementsPickerKeyboard({ eventId: 9999, transfers: [sampleTransfer], page: 1 }).markup],
      ["individualSettlementKeyboard(unmuted)", individualSettlementKeyboard({ settlementId: sampleSet, eventId: 9999, amountPaise: 240000, isMuted: false, page: 2 })],
      ["individualSettlementKeyboard(muted)", individualSettlementKeyboard({ settlementId: sampleSet, eventId: 9999, amountPaise: 240000, isMuted: true, page: 1 })],
      ["splitDetailClearedKeyboard", splitDetailClearedKeyboard({ settlementId: sampleSet, eventId: 9999, includeBack: true, isOwnerContext: true, page: 2 })],
      ["tripReportKeyboard", tripReportKeyboard(9999, true)],
      ["mirrorPairingKeyboard", mirrorPairingKeyboard({ token: sampleMir, mode: "READ_ONLY", botUsername: "wayfare_test_bot" })],
      ["mirrorActiveKeyboard", mirrorActiveKeyboard(9999, "COLLAB")],
      ["receiptVerifyKeyboard", receiptVerifyKeyboard(sampleAct)],
      ["topicOnboardingKeyboard", topicOnboardingKeyboard(42, 9999)],
      ["topicClosedKeyboard", topicClosedKeyboard(9999)],
      ["toneSelectorKeyboard", toneSelectorKeyboard("MINIMAL")],
      ["splitReminderKeyboard(unmuted)", splitReminderKeyboard(sampleSet, 240000, false)],
      ["splitReminderKeyboard(muted)", splitReminderKeyboard(sampleSet, 240000, true)],
      [
        "iouRecordedKeyboard",
        iouRecordedKeyboard({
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
        } satisfies PersonalIouRecord),
      ],
      [
        "owedPickerKeyboard(7)",
        owedPickerKeyboard({
          ious: Array.from({ length: 7 }, (_, i) => ({
            id: `IOU-0000000${i + 1}`,
            person_key: `u${i + 1}`,
            person_label: `User${i + 1}`,
            amount_paise: (i + 1) * 50000,
            paid_paise: 0,
            payment_method: "UPI" as const,
            note: "Dinner split",
            lent_date: "2026-12-13",
            status: "OPEN" as const,
            settled_at: null,
            created_at: "2026-12-13 10:00:00",
          })),
          page: 1,
        }).markup,
      ],
      [
        "individualIouKeyboard",
        individualIouKeyboard(
          {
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
          },
          2
        ),
      ],
      ["iouClearedKeyboard(fromList)", iouClearedKeyboard("IOU-AB12CD34", 2, true)],
      ["iouClearedKeyboard(direct)", iouClearedKeyboard("IOU-AB12CD34")],
      ["iouRepaymentUndoKeyboard", iouRepaymentUndoKeyboard(sampleAct)],
      ["mainMenuKeyboard", mainMenuKeyboard({ activeEventsCount: 2, owedOpenCount: 3 })],
      ["dashboardKeyboard(withOwed)", dashboardKeyboard(2, 3)],
      ["activeEventsKeyboard(fromMenu)", activeEventsKeyboard(sampleEvents, true)],
      ["periodSummaryKeyboard(fromMenu)", periodSummaryKeyboard(true)],
      ["helpQuickKeyboard(direct)", helpQuickKeyboard(false)],
      ["helpQuickKeyboard(fromMenu)", helpQuickKeyboard(true)],
      ["helpFullKeyboard(direct)", helpFullKeyboard(false)],
      ["helpFullKeyboard(fromMenu)", helpFullKeyboard(true)],
      ["settingsHubKeyboard", settingsHubKeyboard({ tone: "MINIMAL", remindersOn: true })],
      ["setupGuideKeyboard", setupGuideKeyboard()],
      ["configReadyKeyboard", configReadyKeyboard()],
      ["configFailedKeyboard", configFailedKeyboard("-1001234567890")],
      ["toneSelectorKeyboard(fromSettings)", toneSelectorKeyboard("BOLD", true)],
      ["poolStatusKeyboard(owner,fromActive)", poolStatusKeyboard(9999, true, true)],
      ["budgetUndoKeyboard", budgetUndoKeyboard(sampleAct)],
    ];

    for (const [name, board] of boards) {
      assertAllCallbackDataWithin64Bytes(board);
      assertStrictlyVerticalWhen3Or4(board, name);
      for (const label of allButtonLabels(board)) {
        expect(label, `${name} must not have Mute All`).not.toMatch(/mute all/i);
        expect(label, `${name} must not have Send to Event Group`).not.toMatch(/send to event group/i);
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

describe("Wayfare v3.3 Cards: Unmapped Members, Paginated Settlements, Rounding Dust, Mirror Test & Terminology", () => {
  it("renders the /members panel with Active Ledger Members, Unmapped Group Members, commands block, and Refresh button", () => {
    const unmapped: UnmappedGroupMember[] = [
      {
        user_id: 21,
        telegram_id: 123456789,
        username: "joseph",
        first_name: "Joseph",
        seen_in_current_event: true,
        seen_in_event_tag: "#Trip2025",
      },
      {
        user_id: 22,
        telegram_id: 987654321,
        username: "vismaya",
        first_name: "Vismaya",
        seen_in_current_event: true,
        seen_in_event_tag: null,
      },
    ];

    const card = renderMembersPanelCard({
      eventTag: "#Goa2026",
      members: [
        sampleMembers[0],
        { ...sampleMembers[1], display_name: "Joseph", alias: "joseph" },
        { ...sampleMembers[2], display_name: "Vizmaya", alias: "vizmaya" },
      ],
      eventManagerParticipantId: 1,
      unmappedMembers: unmapped,
    });
    expect(card).toContain("Event Members</b> · <code>#Goa2026</code>");
    expect(card).toContain("Active Ledger Members (3)");
    expect(card).toContain("@nachoo (Event Manager · Linked)");
    expect(card).toContain("Joseph (Virtual Member)");
    expect(card).toContain("Vizmaya (Virtual Member)");
    expect(card).toContain("Unmapped Group Members (2)");
    expect(card).toContain("@joseph - <code>123456789</code> - seen in <code>#Trip2025</code>");
    expect(card).toContain("@vismaya - <code>987654321</code>");
    expect(card).toContain("/member add name</code> (virtual member)");
    expect(card).toContain("/member add @username/telegram-id");
    expect(card).toContain("/member remove &lt;username/virtual alias&gt;");
    expect(card).toContain("/member merge &lt;virtual alias&gt; &lt;@username/telegram-id&gt;");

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
    expect(prompt).toContain("Full-Group Expenses");
    expect(prompt).toContain("4");
    expect(prompt).toContain("₹8,000.00");
    expect(prompt).toContain("Custom partial splits");
  });

  it("renders Settlement Summary with Rounding Dust, paginated Settlements picker, and streamlined Individual Card", () => {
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
    expect(summary).toContain("Rounding Dust: ₹0.01 (Within ₹1.00 parity)");
    expect(summary).toContain("Tap Settlements");

    const overviewKb = settlementOverviewKeyboard(9999, true, true);
    expect(allButtonLabels(overviewKb)).toEqual([
      "Settlements",
      "Shareable Report",
      "Refresh",
    ]);

    const emptyOverviewKb = settlementOverviewKeyboard(9999, false, true);
    expect(allButtonLabels(emptyOverviewKb)).toEqual([
      "Shareable Report",
      "Refresh",
    ]);

    // Paginated picker: 12 pending transfers across 3 pages (5 per page)
    const manyTransfers: SettlementRecord[] = Array.from({ length: 12 }, (_, idx) => ({
      ...sampleTransfer,
      id: `SET-000000${String(idx + 1).padStart(2, "0")}`,
      from_label: `Member${idx + 1}`,
      amount_paise: (idx + 1) * 10000,
    }));

    const p1 = settlementsPickerKeyboard({ eventId: 9999, transfers: manyTransfers, page: 1 });
    expect(p1.page).toBe(1);
    expect(p1.totalPages).toBe(3);
    assertAllCallbackDataWithin64Bytes(p1.markup);
    expect(p1.markup.inline_keyboard).toHaveLength(7); // 5 items + pager + Summary
    expect(p1.markup.inline_keyboard[5].map((b) => b.text)).toEqual(["Page 1 / 3", "Next →"]);
    expect(p1.markup.inline_keyboard[5][0].callback_data).toBe(CB.SET_PAGE_NOOP);

    const p2 = settlementsPickerKeyboard({ eventId: 9999, transfers: manyTransfers, page: 2 });
    expect(p2.markup.inline_keyboard[5].map((b) => b.text)).toEqual(["← Prev", "Page 2 / 3", "Next →"]);

    const p3 = settlementsPickerKeyboard({ eventId: 9999, transfers: manyTransfers, page: 3 });
    expect(p3.markup.inline_keyboard).toHaveLength(4); // 2 items + pager + Summary
    expect(p3.markup.inline_keyboard[2].map((b) => b.text)).toEqual(["← Prev", "Page 3 / 3"]);

    // Short list (<= 5): omits pagination controls completely
    const shortPicker = settlementsPickerKeyboard({ eventId: 9999, transfers: manyTransfers.slice(0, 3), page: 1 });
    expect(shortPicker.totalPages).toBe(1);
    expect(shortPicker.markup.inline_keyboard).toHaveLength(4); // 3 items + Summary
    expect(allButtonLabels(shortPicker.markup)).not.toContain("Page 1 / 1");

    const listCard = renderSettlementsListCard({
      eventTag: "#Goa2026",
      totalCount: 12,
      page: 2,
      totalPages: 3,
    });
    expect(listCard).toContain("Pending Settlements</b> · <code>#Goa2026</code>");
    expect(listCard).toContain("Page 2 of 3");

    const indivCard = renderIndividualSettlementCard(sampleTransfer);
    expect(indivCard).toContain("Settlement</b> · <code>SET-77B2D4M9</code>");
    expect(indivCard).toContain("Viz</code> → <code>@nachoo");

    const indivKb = individualSettlementKeyboard({
      settlementId: sampleTransfer.id,
      eventId: sampleTransfer.event_id,
      amountPaise: sampleTransfer.amount_paise,
      isMuted: false,
      page: 2,
    });
    expect(allButtonLabels(indivKb)).toEqual([
      "Mark Paid · ₹2,400.00",
      "Mute",
      "← Settlements",
    ]);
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
    expect(digest).toMatch(/Food\s+50%\s+₹5,000\.00/);
    expect(digest).toMatch(/Transport\s+30%\s+₹3,000\.00/);
    expect(digest).toContain("Event Shares");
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
    expect(dash).toContain("Event Shares (2)");
    expect(dash).toContain("2 active events");
    expect(dash).toMatch(/Food\s+50%\s+₹5,000\.00/);
    expect(dash).toContain("Food 83% of ₹6,000.00");
    expect(dash).toMatch(/Transport\s+30%\s+₹3,000\.00/);
    expect(dash).toContain("━━━━━─────");
    expect(dash).not.toContain("Owed to You");
    expect(dash).not.toMatch(/\b(trip|cap|kitty)\b/i);

    const dashWithOwed = renderMonthlyDashboardCard({
      yearMonth: "2026-11",
      pocketPaise: 3000000,
      spendCapPaise: 2000000,
      personalPaise: 800000,
      personalCount: 10,
      tripSharePaise: 200000,
      activeTripsCount: 2,
      daysLeft: 10,
      topCategories: [],
      owedToYouPaise: 250000,
      owedOpenCount: 2,
    });
    expect(dashWithOwed).toContain("Owed to You (2)");
    expect(dashWithOwed).toContain("₹2,500.00");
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

describe("Wayfare v3.4 Swiss Minimalist Primitives, Active Events Drill-Down & Clearance Progress", () => {
  it("renders architectural hairline progress bars clamped cleanly to [0, 1]", () => {
    expect(progressBar(0)).toBe("──────────");
    expect(progressBar(0.5)).toBe("━━━━━─────");
    expect(progressBar(1.4)).toBe("━━━━━━━━━━");
    expect(progressBar(-0.2, 8)).toBe("────────");
  });

  it("enforces <= 30-char mobile line width and HTML escaping in swissTable and swissCategoryTable", () => {
    const tbl = swissTable([
      { label: "Extremely Long Ledger Row Label That Must Truncate", value: "₹1,25,000.00" },
      "---",
      { label: "R&D <Budget>", value: "₹5,000.00" },
    ]);
    expect(tbl.startsWith("<pre>")).toBe(true);
    expect(tbl.endsWith("</pre>")).toBe(true);
    expect(tbl).toContain("R&amp;D &lt;Budget&gt;");

    const unescapedLines = tbl
      .slice(5, -6)
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .split("\n");
    for (const line of unescapedLines) {
      expect(line.length).toBeLessThanOrEqual(SWISS_TABLE_WIDTH);
    }

    const catTbl = swissCategoryTable([
      { category: "Entertainment", pct: 48, amount: "₹12,450.00" },
      { category: "Food", pct: 52, amount: "₹13,550.00" },
    ]);
    const catLines = catTbl.slice(5, -6).split("\n");
    for (const line of catLines) {
      expect(line.length).toBeLessThanOrEqual(SWISS_TABLE_WIDTH);
    }
  });

  it("renders interactive Active Events card and picker keyboard pointing to CB.NAV_POOL", () => {
    expect(renderActiveEventsCard([])).toContain("No active events yet.");

    const active: EventRecord[] = [
      { id: 101, tag: "#Goa2026", name: "Goa2026", thread_id: 11, custodian_participant_id: 1, target_budget_paise: 5000000, ledger_version: 2, status: "ACTIVE", last_kitty_alert_at: null },
      { id: 102, tag: "#Dinner", name: "Dinner", thread_id: 12, custodian_participant_id: 1, target_budget_paise: 0, ledger_version: 1, status: "ACTIVE", last_kitty_alert_at: null },
    ];
    const card = renderActiveEventsCard(active);
    expect(card).toContain("Active Events</b> · <code>2</code>");
    expect(card).toContain("#Goa2026");
    expect(card).toContain("₹50,000.00");
    expect(card).toContain("No budget");

    const kb = activeEventsKeyboard(active);
    expect(kb.inline_keyboard).toHaveLength(2);
    expect(kb.inline_keyboard[0][0]).toEqual({
      text: "#Goa2026 · ₹50,000.00",
      callback_data: `${CB.NAV_POOL}101`,
    });
    expect(kb.inline_keyboard[1][0]).toEqual({
      text: "#Dinner",
      callback_data: `${CB.NAV_POOL}102`,
    });
  });

  it("renders live settlement clearance progress and expandable long transfer lists", () => {
    const partial = renderSplitDetailClearedCard(sampleTransfer, "@nachoo", 2);
    expect(partial).toContain("Settlement Cleared");
    expect(partial).toContain("2 transfers remaining.");

    const done = renderSplitDetailClearedCard(sampleTransfer, "@nachoo", 0);
    expect(done).toContain("Event fully settled — zero transfers remaining.");

    const manyTransfers: SettlementRecord[] = Array.from({ length: 7 }, (_, i) => ({
      ...sampleTransfer,
      id: `SET-0000000${i + 1}`,
      from_label: `User${i + 1}`,
    }));
    const longOverview = renderSettlementOverviewCard({
      eventTag: "#Goa2026",
      totalSpendPaise: 700000,
      memberLabels: ["@nachoo", "User1", "User2"],
      transfers: manyTransfers,
      parityDeltaPaise: 0,
      parityAllowed: true,
      tone: "MINIMAL",
    });
    expect(longOverview).toContain("<blockquote expandable>");
  });

  it("includes every active Wayfare command in /help under Telegram's 4096-char limit", () => {
    const help = renderHelpCard();
    expect(help.length).toBeLessThan(4096);
    expect(help).not.toContain("<blockquote>");

    const requiredCommands = [
      "/start",
      "/menu",
      "/settings",
      "/help",
      "/config",
      "/pocket",
      "/budget",
      "/today",
      "/month",
      "/recent",
      "/lent",
      "/owed",
      "/repaid",
      "/export",
      "/members",
      "/member add",
      "/member remove",
      "/member merge",
      "/deposit",
      "/pool",
      "/status",
      "/pool atm",
      "/pool bank",
      "/pool swap",
      "/settle",
      "/report",
      "/mirror",
      "/add",
      "/tone",
      "/remind",
      "/reminders",
      "/restore",
      "/wipe",
      "/hardwipe",
    ];
    for (const cmd of requiredCommands) {
      expect(help, `/help missing ${cmd}`).toContain(cmd);
    }
    expect(help).not.toMatch(/\/cap|\/inflate|\/kitty|#kitty/i);
  });

  it("omits standard purple <blockquote> on routine cards while keeping <blockquote expandable> for long lists only", () => {
    const shortEntries = Array.from({ length: 4 }, (_, i) => ({
      expense_date: `2026-11-0${i + 1}`,
      category: "Food",
      description: `Meal ${i + 1}`,
      amount_paise: 25000,
      payment_method: "UPI",
    }));
    const longEntries = Array.from({ length: 10 }, (_, i) => ({
      expense_date: `2026-11-${String(i + 1).padStart(2, "0")}`,
      category: "Food",
      description: `Meal ${i + 1}`,
      amount_paise: 25000,
      payment_method: "UPI",
    }));

    const routineCards = [
      renderStartCard(true),
      renderStartCard(false),
      renderHelpCard(),
      renderMembersPanelCard({
        eventTag: "#Goa2026",
        members: sampleMembers,
        eventManagerParticipantId: 1,
        unmappedMembers: [
          {
            user_id: 21,
            telegram_id: 123456789,
            username: "joseph",
            first_name: "Joseph",
            seen_in_current_event: true,
            seen_in_event_tag: null,
          },
        ],
      }),
      renderWipeConfirmCard(
        "#Goa2026",
        { txCount: 5, txTotalPaise: 100000, depositCount: 1, swapCount: 0, settlementCount: 1 },
        false
      ),
      renderWipeConfirmCard(
        "#Goa2026",
        { txCount: 5, txTotalPaise: 100000, depositCount: 1, swapCount: 1, settlementCount: 1 },
        true
      ),
      renderMonthlyDigestCard({
        yearMonth: "2026-11",
        pocketPaise: 3000000,
        personalPaise: 800000,
        eventSharePaise: 200000,
        txCount: 10,
        categories: [{ category: "Food", total_paise: 500000, tx_count: 5 }],
        aiAudit: "Steady month overall.",
      }),
      renderCsvExportCaption({
        label: "Nov 2026",
        scope: "Personal + Events",
        rowCount: 12,
        rowUnit: "tx",
        totalPaise: 800000,
      }),
      renderPeriodSummaryCard({
        title: "Today's Spend",
        subtitle: "04 Nov",
        totalPaise: 100000,
        entries: shortEntries,
      }),
      renderSettlementOverviewCard({
        eventTag: "#Goa2026",
        totalSpendPaise: 240000,
        memberLabels: ["@nachoo", "Viz"],
        transfers: [sampleTransfer],
        parityDeltaPaise: 0,
        parityAllowed: true,
        tone: "MINIMAL",
      }),
    ];

    for (const card of routineCards) {
      expect(card).not.toContain("<blockquote");
    }

    const longPeriod = renderPeriodSummaryCard({
      title: "Monthly Personal Spend",
      subtitle: "Nov 2026",
      totalPaise: 250000,
      entries: longEntries,
    });
    expect(longPeriod).toContain("<blockquote expandable>");
  });
});

describe("Wayfare v3.5 Native Telegram Command Menu & Quick Navigation", () => {
  it("validates Telegram setMyCommands specs for both Owner and Event Group menus", () => {
    for (const [label, specs] of [
      ["OWNER_BOT_COMMANDS", OWNER_BOT_COMMANDS],
      ["EVENT_GROUP_BOT_COMMANDS", EVENT_GROUP_BOT_COMMANDS],
    ] as const) {
      expect(specs.length, `${label} must be non-empty`).toBeGreaterThan(0);
      const seen = new Set<string>();
      for (const item of specs) {
        expect(item.command, `${label} invalid command "${item.command}"`).toMatch(/^[a-z0-9_]{1,32}$/);
        expect(item.description.length).toBeGreaterThan(0);
        expect(item.description.length).toBeLessThanOrEqual(256);
        expect(seen.has(item.command), `${label} duplicate command "${item.command}"`).toBe(false);
        expect(item.command).not.toMatch(/^(cap|inflate|kitty)$/);
        seen.add(item.command);
      }
    }

    expect(EVENT_GROUP_BOT_COMMANDS.map((c) => c.command)).toEqual(["add", "pool", "settle", "report"]);
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("help");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("members");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("pool");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("lent");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("owed");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("repaid");
  });

  it("renders /config ready card with Command Menu sync status and zero purple blockquotes", () => {
    const synced = renderConfigReadyCard("Wayfare Vault", "MINIMAL", true);
    expect(synced).toContain("Command Menu");
    expect(synced).toContain("Synced");
    expect(synced).not.toContain("<blockquote");

    const pending = renderConfigReadyCard("Wayfare Vault", "BOLD", false);
    expect(pending).toContain("Pending");
  });

  it("wires quick navigation across Start, Event Status/Pool (owner vs. group), and Members", () => {
    const startKb = startActiveKeyboard();
    expect(startKb.inline_keyboard).toHaveLength(3);
    expect(allButtonLabels(startKb)).toEqual([
      "Active Events",
      "This Month Log",
      "Command Reference",
    ]);
    expect(startKb.inline_keyboard[2][0].callback_data).toBe(CB.OPEN_HELP);

    const ownerPoolKb = poolStatusKeyboard(9999, true);
    expect(ownerPoolKb.inline_keyboard).toHaveLength(4);
    expect(allButtonLabels(ownerPoolKb)).toEqual([
      "Calculate Settlement",
      "Event Members",
      "Shareable Report",
      "Refresh",
    ]);
    expect(ownerPoolKb.inline_keyboard[1][0].callback_data).toBe(`${CB.NAV_MEMBERS}9999`);

    const groupPoolKb = poolStatusKeyboard(9999, false);
    expect(groupPoolKb.inline_keyboard).toHaveLength(3);
    expect(allButtonLabels(groupPoolKb)).toEqual([
      "Calculate Settlement",
      "Shareable Report",
      "Refresh",
    ]);

    const directMembersKb = membersPanelKeyboard(9999, false);
    expect(directMembersKb.inline_keyboard).toHaveLength(1);
    expect(directMembersKb.inline_keyboard[0]).toHaveLength(1);
    expect(directMembersKb.inline_keyboard[0][0].callback_data).toBe(`${CB.MEM_REF}9999`);

    const fromPoolMembersKb = membersPanelKeyboard(9999, true);
    expect(fromPoolMembersKb.inline_keyboard).toHaveLength(1);
    expect(fromPoolMembersKb.inline_keyboard[0].map((b) => b.text)).toEqual([
      "← Event Status",
      "Refresh",
    ]);
    expect(fromPoolMembersKb.inline_keyboard[0][0].callback_data).toBe(`${CB.NAV_POOL}9999`);
    expect(fromPoolMembersKb.inline_keyboard[0][1].callback_data).toBe(`${CB.MEM_REF}9999:back`);
  });
});

describe("Wayfare v3.8 Unified In-Place Menu System, Two-Tier /help, Settings Hub & Universal Undo", () => {
  it("renders live Main Menu, Settings Hub, Setup Guide, and Undo cards with zero purple blockquotes", () => {
    const mainMenu = renderMainMenuCard({
      yearMonth: "2026-12",
      monthSpentPaise: 1450000,
      effectiveBudgetPaise: 2500000,
      owedPaise: 150000,
      owedOpenCount: 2,
      activeEventsCount: 1,
      tone: "MINIMAL",
      remindersOn: true,
      configured: true,
    });
    expect(mainMenu).toContain("Wayfare</b> · <code>Main Menu</code>");
    expect(mainMenu).toContain("₹14,500.00");
    expect(mainMenu).toContain("Owed to You (2)");
    expect(mainMenu).toContain("MINIMAL · ON");
    expect(mainMenu).not.toContain("<blockquote");

    const settingsCard = renderSettingsHubCard({
      configured: true,
      tone: "BOLD",
      remindersOn: false,
      pocketPaise: 3000000,
      spendCapPaise: 2000000,
      yearMonth: "2026-12",
      notice: "Telegram / command menu synced.",
    });
    expect(settingsCard).toContain("Settings &amp; Setup");
    expect(settingsCard).toContain("BOLD");
    expect(settingsCard).toContain("OFF");
    expect(settingsCard).toContain("Telegram / command menu synced.");
    expect(settingsCard).not.toContain("<blockquote");

    const setupGuide = renderSetupGuideCard(false);
    expect(setupGuide).toContain("Workspace Setup");
    expect(setupGuide).toContain("/config");
    expect(setupGuide).not.toContain("<blockquote");

    const budgetUndone = renderBudgetUndoneCard({
      yearMonth: "2026-12",
      label: "Monthly Pocket",
      restoredValue: "₹25,000.00",
    });
    expect(budgetUndone).toContain("Budget Change Undone");
    expect(budgetUndone).toContain("₹25,000.00");
    expect(budgetUndone).not.toContain("<blockquote");

    const repayUndone = renderIouRepaymentUndoneCard({
      personLabel: "Jo",
      revertedPaise: 50000,
      restoredCount: 2,
    });
    expect(repayUndone).toContain("Repayment Undone");
    expect(repayUndone).toContain("2 IOUs");
    expect(repayUndone).not.toContain("<blockquote");
  });

  it("renders compact two-tier /help Quick-Start and Full Command Guide with consistent Back trails", () => {
    const quick = renderHelpQuickCard();
    expect(quick.length).toBeLessThan(1500);
    expect(quick).toContain("Quick Start");
    expect(quick).toContain("/lent");
    expect(quick).toContain("/owed");
    expect(quick).toContain("/repaid");
    expect(quick).toContain("/pocket");
    expect(quick).toContain("/settle");
    expect(quick).not.toContain("<blockquote");

    const quickKb = helpQuickKeyboard(true);
    expect(allButtonLabels(quickKb)).toEqual([
      "Expand Full Command Guide",
      "Settings & Setup",
      "← Main Menu",
    ]);

    const fullKb = helpFullKeyboard(true);
    expect(fullKb.inline_keyboard).toHaveLength(1);
    expect(allButtonLabels(fullKb)).toEqual(["← Quick Start", "← Main Menu"]);
  });

  it("wires Main Menu, Settings, Dashboard Owed shortcut, and Back trails cleanly", () => {
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("menu");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("settings");
    expect(EVENT_GROUP_BOT_COMMANDS.map((c) => c.command)).not.toContain("menu");

    const dashWithOwed = dashboardKeyboard(2, 3);
    expect(allButtonLabels(dashWithOwed)).toEqual([
      "Refresh",
      "This Month Log",
      "Active Events (2)",
      "Owed to You (3)",
      "Export CSV",
    ]);

    const menuKb = mainMenuKeyboard({ activeEventsCount: 2, owedOpenCount: 3 });
    expect(menuKb.inline_keyboard).toHaveLength(5);
    expect(allButtonLabels(menuKb)).toEqual([
      "Personal Spend",
      "Owed to You (3)",
      "Active Events (2)",
      "Settings & Setup",
      "Help & Commands",
    ]);

    const toneFromSettings = toneSelectorKeyboard("MINIMAL", true);
    expect(toneFromSettings.inline_keyboard).toHaveLength(4);
    expect(allButtonLabels(toneFromSettings)[3]).toBe("← Settings");

    const poolFromActive = poolStatusKeyboard(9999, true, true);
    expect(allButtonLabels(poolFromActive)).toEqual([
      "Calculate Settlement",
      "Event Members",
      "Shareable Report",
      "Refresh",
      "← Active Events",
    ]);

    const owedFromMenu = owedPickerKeyboard({ ious: [], page: 1, fromMainMenu: true }).markup;
    expect(allButtonLabels(owedFromMenu)).toEqual(["← Main Menu"]);

    const repayUndoKb = iouRepaymentUndoKeyboard("ACT-99Z8Y7X6");
    expect(repayUndoKb.inline_keyboard).toHaveLength(2);
    expect(allButtonLabels(repayUndoKb)).toEqual(["Undo Repayment", "View Owed to You"]);
  });
});

