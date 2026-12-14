import { describe, expect, it } from "vitest";
import { EVENT_GROUP_BOT_COMMANDS, OWNER_BOT_COMMANDS } from "../src/config/commands";
import { CB } from "../src/config/constants";
import { normalizeTrackerTag } from "../src/db/trackers";
import { buildTrackerCsv } from "../src/domain/csv";
import { buildShareableTripReport } from "../src/domain/report";
import {
  EventRecord,
  ParticipantRecord,
  PersonalIouRecord,
  PersonalTrackerRecord,
  SettlementRecord,
  UnmappedGroupMember,
} from "../src/types/domain";
import { InlineKeyboardMarkup } from "../src/types/telegram";
import {
  renderArchivedTrackerDetailCard,
  renderArchivedTrackersCard,
  renderActiveEventsCard,
  renderBudgetUndoneCard,
  renderCapAppliedCard,
  renderCapConfirmCard,
  renderCollabPendingAck,
  renderCommandSyntaxCard,
  renderConfigPanelCard,
  renderConfigReadyCard,
  renderConfigRelinkCard,
  renderCsvExportCaption,
  renderDepositCard,
  renderHelpCard,
  renderHelpQuickCard,
  renderIndividualSettlementCard,
  renderIouReminderCard,
  renderIouRepaymentUndoneCard,
  renderKittySwapCard,
  renderLedgerBudgetPromptCard,
  renderLedgerCreatePromptCard,
  renderLowKittyAlertCard,
  renderManualReminderCard,
  renderMembersPanelCard,
  renderMirrorModeNotice,
  renderMirrorPairingCard,
  renderMirrorTestCard,
  renderMonthlyDashboardCard,
  renderMonthlyDigestCard,
  renderPeriodSummaryCard,
  renderPoolStatusCard,
  renderReminderResolvedCard,
  renderReminderSnoozedCard,
  renderRemindersSettingsCard,
  renderRetroSplitPromptCard,
  renderSettlementOverviewCard,
  renderSettlementsListCard,
  renderSplitDetailClearedCard,
  renderSplitReminderCard,
  renderStartCard,
  renderTopicOnboardingCard,
  renderTrackerArchiveConfirmCard,
  renderTrackerBudgetCard,
  renderTrackerCreatedCard,
  renderTrackerDashboardCard,
  renderTrackerHistoryCard,
  renderTrackersOverviewCard,
  renderTripExpenseSlip,
  renderTxDraftCard,
  renderWipeConfirmCard,
  renderWipedEventCard,
} from "../src/ui/cards";
import {
  escapeHTML,
  formatCadenceLabel,
  formatINRCompact,
  previousYearMonth,
  progressBar,
  swissCategoryTable,
  swissTable,
} from "../src/ui/html";
import {
  activeEventsKeyboard,
  archivedTrackerDetailKeyboard,
  archivedTrackersKeyboard,
  auditRestoreKeyboard,
  balanceAddedKeyboard,
  budgetUndoKeyboard,
  categoryPickerKeyboard,
  configFailedKeyboard,
  configPanelKeyboard,
  configReadyKeyboard,
  configRelinkKeyboard,
  confirmKeyboard,
  dashboardKeyboard,
  depositOwnerKeyboard,
  expenseShortfallKeyboard,
  helpFullKeyboard,
  helpQuickKeyboard,
  individualIouKeyboard,
  individualSettlementKeyboard,
  iouClearedKeyboard,
  iouPersonDetailKeyboard,
  iouRecordedKeyboard,
  iouReminderKeyboard,
  iouRepaymentUndoKeyboard,
  ledgerPromptCancelKeyboard,
  manualReminderKeyboard,
  membersPanelKeyboard,
  mirrorActiveKeyboard,
  mirrorPairingKeyboard,
  owedPickerKeyboard,
  payerPickerKeyboard,
  periodSummaryKeyboard,
  personalSlipKeyboard,
  poolStatusKeyboard,
  receiptVerifyKeyboard,
  remindersSettingsKeyboard,
  retroSplitKeyboard,
  settlementOverviewKeyboard,
  settlementsPickerKeyboard,
  shortfallMemberPickerKeyboard,
  splitDetailClearedKeyboard,
  splitReminderKeyboard,
  startActiveKeyboard,
  swapOwnerKeyboard,
  swapShortfallKeyboard,
  topicClosedKeyboard,
  topicOnboardingKeyboard,
  trackerArchiveConfirmKeyboard,
  trackerBudgetKeyboard,
  trackerDashboardKeyboard,
  trackerHistoryKeyboard,
  trackersOverviewKeyboard,
  tripReportKeyboard,
  tripSlipMirrorKeyboard,
  tripSlipOwnerKeyboard,
  txDraftAmountKeyboard,
  txDraftLedgerPickerKeyboard,
  txDraftMethodKeyboard,
  txDraftPurposeKeyboard,
  txLedgerPickerKeyboard,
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

function assertCompactMobileRows(markup: InlineKeyboardMarkup, label: string) {
  for (const row of markup.inline_keyboard) {
    const maxCols = row.every((btn) => btn.text.length <= 10) ? 4 : 3;
    expect(row.length, `${label} row must have at most ${maxCols} buttons`).toBeLessThanOrEqual(maxCols);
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
      ["auditRestoreKeyboard(BAL)", auditRestoreKeyboard("BAL", "BAL-AB12CD34")],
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
      ["iouClearedKeyboard(fromList)", iouClearedKeyboard("IOU-AB12CD34", 2)],
      ["iouClearedKeyboard(direct)", iouClearedKeyboard("IOU-AB12CD34")],
      ["iouRepaymentUndoKeyboard", iouRepaymentUndoKeyboard(sampleAct)],
      ["dashboardKeyboard(withOwed)", dashboardKeyboard(2, 3)],
      ["helpQuickKeyboard", helpQuickKeyboard()],
      ["helpFullKeyboard", helpFullKeyboard()],
      ["configReadyKeyboard", configReadyKeyboard()],
      ["configPanelKeyboard", configPanelKeyboard()],
      ["configRelinkKeyboard", configRelinkKeyboard()],
      ["configFailedKeyboard", configFailedKeyboard("-1001234567890")],
      [
        "remindersSettingsKeyboard",
        remindersSettingsKeyboard({
          cadenceHours: 72,
          splitNudgesOn: true,
          iouRemindersOn: true,
          includeBackToConfig: true,
        }),
      ],
      ["iouReminderKeyboard", iouReminderKeyboard({ reminderId: 42, iouId: "IOU-AB12CD34", remainingPaise: 500000 })],
      ["manualReminderKeyboard", manualReminderKeyboard(42)],
      [
        "iouPersonDetailKeyboard",
        iouPersonDetailKeyboard({
          personKey: "hashim",
          page: 1,
          ious: [
            {
              id: "IOU-11111111",
              person_key: "hashim",
              person_label: "Hashim",
              amount_paise: 300000,
              paid_paise: 0,
              payment_method: "UPI",
              note: "Flight",
              lent_date: "2026-12-10",
              status: "OPEN",
              settled_at: null,
              created_at: "2026-12-10 10:00:00",
            },
            {
              id: "IOU-22222222",
              person_key: "hashim",
              person_label: "Hashim",
              amount_paise: 200000,
              paid_paise: 0,
              payment_method: "CASH",
              note: "Dinner",
              lent_date: "2026-12-11",
              status: "OPEN",
              settled_at: null,
              created_at: "2026-12-11 10:00:00",
            },
          ],
        }),
      ],
      [
        "trackersOverviewKeyboard",
        trackersOverviewKeyboard([
          {
            id: 1,
            tag: "#Doctor",
            name: "Doctor",
            thread_id: 55,
            dashboard_message_id: 120,
            target_budget_paise: 5000000,
            include_in_monthly: 1,
            status: "ACTIVE",
            created_at: "2026-12-01 00:00:00",
            updated_at: "2026-12-01 00:00:00",
            total_paise: 1250000,
          },
        ]),
      ],
      [
        "trackerDashboardKeyboard",
        trackerDashboardKeyboard(
          {
            id: 1,
            tag: "#Doctor",
            name: "Doctor",
            thread_id: 55,
            dashboard_message_id: 120,
            target_budget_paise: 5000000,
            include_in_monthly: 1,
            status: "ACTIVE",
            created_at: "2026-12-01 00:00:00",
            updated_at: "2026-12-01 00:00:00",
          },
          true
        ),
      ],
      ["personalSlipKeyboard(linked)", personalSlipKeyboard(sampleTx, "UPI", "https://t.me/c/123456789/99", "#Doctor")],
      [
        "txLedgerPickerKeyboard",
        txLedgerPickerKeyboard(
          sampleTx,
          [
            { id: 1, tag: "#Doctor" },
            { id: 2, tag: "#Home" },
          ],
          1
        ),
      ],
      [
        "trackersOverviewKeyboard(withArchived)",
        trackersOverviewKeyboard(
          [
            {
              id: 1,
              tag: "#Doctor",
              name: "Doctor",
              thread_id: 55,
              dashboard_message_id: 120,
              target_budget_paise: 5000000,
              include_in_monthly: 1,
              status: "ACTIVE",
              created_at: "2026-12-01 00:00:00",
              updated_at: "2026-12-01 00:00:00",
              total_paise: 1250000,
            },
          ],
          2
        ),
      ],
      ["trackerHistoryKeyboard", trackerHistoryKeyboard({ trackerId: 1, page: 2, totalPages: 3 })],
      [
        "trackerBudgetKeyboard(set)",
        trackerBudgetKeyboard({
          id: 1,
          tag: "#Doctor",
          name: "Doctor",
          thread_id: 55,
          dashboard_message_id: 120,
          target_budget_paise: 5000000,
          include_in_monthly: 1,
          status: "ACTIVE",
          created_at: "2026-12-01 00:00:00",
          updated_at: "2026-12-01 00:00:00",
        }),
      ],
      [
        "trackerBudgetKeyboard(none)",
        trackerBudgetKeyboard({
          id: 1,
          tag: "#Doctor",
          name: "Doctor",
          thread_id: 55,
          dashboard_message_id: 120,
          target_budget_paise: 0,
          include_in_monthly: 1,
          status: "ACTIVE",
          created_at: "2026-12-01 00:00:00",
          updated_at: "2026-12-01 00:00:00",
        }),
      ],
      ["trackerArchiveConfirmKeyboard", trackerArchiveConfirmKeyboard(1)],
      [
        "archivedTrackersKeyboard",
        archivedTrackersKeyboard([
          {
            id: 9,
            tag: "#OldCar",
            name: "OldCar",
            thread_id: null,
            dashboard_message_id: null,
            target_budget_paise: 0,
            include_in_monthly: 0,
            status: "ARCHIVED",
            created_at: "2026-01-01 00:00:00",
            updated_at: "2026-06-01 00:00:00",
            total_paise: 450000,
          },
        ]),
      ],
      ["archivedTrackerDetailKeyboard", archivedTrackerDetailKeyboard(9)],
      ["ledgerPromptCancelKeyboard", ledgerPromptCancelKeyboard("ACT-99Z8Y7X6")],
      ["tripSlipMirrorKeyboard(unified)", tripSlipMirrorKeyboard({ txId: sampleTx, hasReceipt: true, paymentSource: "PERSONAL", paymentMethod: "UPI" })],
      ["tripSlipMirrorKeyboard(pending)", tripSlipMirrorKeyboard({ txId: sampleTx, hasReceipt: false, pendingApproval: true })],
      ["txDraftAmountKeyboard", txDraftAmountKeyboard("DFT-9K2M4P1A")],
      ["txDraftPurposeKeyboard", txDraftPurposeKeyboard("DFT-9K2M4P1A")],
      ["txDraftMethodKeyboard(PERSONAL)", txDraftMethodKeyboard("DFT-9K2M4P1A", "PERSONAL")],
      [
        "txDraftMethodKeyboard(PERSONAL+Ledger)",
        txDraftMethodKeyboard("DFT-9K2M4P1A", "PERSONAL", {
          showLedgerButton: true,
          currentLedgerTag: "#Doctor",
        }),
      ],
      [
        "txDraftLedgerPickerKeyboard",
        txDraftLedgerPickerKeyboard("DFT-9K2M4P1A", [{ id: 1, tag: "#Doctor" }], 1),
      ],
      ["txDraftMethodKeyboard(EVENT)", txDraftMethodKeyboard("DFT-9K2M4P1A", "EVENT")],
      ["balanceAddedKeyboard", balanceAddedKeyboard("BAL-7K9M2P4A", "UPI")],
      ["budgetUndoKeyboard", budgetUndoKeyboard(sampleAct)],
    ];

    for (const [name, board] of boards) {
      assertAllCallbackDataWithin64Bytes(board);
      assertCompactMobileRows(board, name);
      for (const label of allButtonLabels(board)) {
        expect(label, `${name} must not have Mute All`).not.toMatch(/mute all/i);
        expect(label, `${name} must not have Send to Event Group`).not.toMatch(/send to event group/i);
        expect(label, `${name} must not use Cap/Kitty`).not.toMatch(/\b(cap|kitty)\b/i);
      }
    }
  });

  it("keeps short non-destructive pairs horizontal and long/destructive pairs vertical", () => {
    expect(depositOwnerKeyboard("DEP-48A2C9K1", "UPI").inline_keyboard).toHaveLength(1);
    expect(depositOwnerKeyboard("DEP-48A2C9K1", "UPI").inline_keyboard[0]).toHaveLength(2);

    expect(tripSlipMirrorKeyboard({ txId: "TX-84K2A9P3", hasReceipt: false }).inline_keyboard).toHaveLength(1);
    expect(tripSlipMirrorKeyboard({ txId: "TX-84K2A9P3", hasReceipt: false }).inline_keyboard[0].map((b) => b.text)).toEqual([
      "Split Details",
      "Undo",
    ]);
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
    });
    expect(summary).toContain("Pending Transfers");
    expect(summary).toContain("Viz</code> → <code>@nachoo");
    expect(summary).toContain("Rounding Dust: ₹0.01 (Within ₹1.00 parity)");
    expect(summary).toContain("Tap Settlements");

    const overviewKb = settlementOverviewKeyboard(9999, true, true);
    expect(allButtonLabels(overviewKb)).toEqual([
      "✅ Settlements",
      "📋 Overview Summary",
      "Refresh",
    ]);

    const emptyOverviewKb = settlementOverviewKeyboard(9999, false, true);
    expect(allButtonLabels(emptyOverviewKb)).toEqual([
      "📋 Overview Summary",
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
    const kb = mirrorActiveKeyboard(9999, "COLLAB");
    expect(kb.inline_keyboard).toHaveLength(2);
    const labels = allButtonLabels(kb);
    expect(labels).toEqual([
      "Mode: Collab ↻",
      "Post Live Summary",
      "Test Connection",
      "Unlink & Leave",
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
    expect(digest).toContain("Food — <b>₹5,000.00</b> <i>(50%)</i>");
    expect(digest).toContain("Transport — <b>₹3,000.00</b> <i>(30%)</i>");
    expect(digest).toContain("Event Shares");
    expect(digest).not.toMatch(/Trip/i);
    expect(digest).not.toContain("<pre>");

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
    expect(dash).toContain("Food — <b>₹5,000.00</b> <i>(50%)</i>");
    expect(dash).toContain("Food 83% of ₹6,000.00");
    expect(dash).toContain("Transport — <b>₹3,000.00</b> <i>(30%)</i>");
    expect(dash).toContain("█████░░░░░");
    expect(dash).not.toContain("<pre>");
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
      topupsPaise: 500000,
      topupsCount: 2,
    });
    expect(dashWithOwed).toContain("Owed to You (2)");
    expect(dashWithOwed).toContain("₹2,500.00");
    expect(dashWithOwed).toContain("Top-ups (2)");
    expect(dashWithOwed).toContain("+₹5,000.00");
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
    expect(cards[14]).toContain("███░░░░░░░");

    expect(allButtonLabels(dashboardKeyboard(2))).toContain("🎉 Events (2)");
    expect(undoWipeKeyboard(1).inline_keyboard[0][0].text).toBe("Restore Event");
    expect(tripReportKeyboard(1, true).inline_keyboard[0][0].text).toBe("Export Event CSV");
    expect(topicOnboardingKeyboard(1, 1).inline_keyboard[0][0].text).toBe("💸 Set ₹10k Budget");
  });
});

describe("Wayfare v3.12 Solid-Block Progress Bars, Native Zero-<pre> Mobile Cards & Active Events Drill-Down", () => {
  it("renders crisp thick solid-block progress bars clamped cleanly to [0, 1]", () => {
    expect(progressBar(0)).toBe("░░░░░░░░░░");
    expect(progressBar(0.5)).toBe("█████░░░░░");
    expect(progressBar(1.4)).toBe("██████████");
    expect(progressBar(-0.2, 8)).toBe("░░░░░░░░");
    expect(progressBar(0.6)).toBe("██████░░░░");
  });

  it("renders clean native HTML lines without cluttering <pre> copy boxes in swissTable and swissCategoryTable", () => {
    const tbl = swissTable([
      { label: "Topics", value: "5 / 5 Ready" },
      "---",
      { label: "R&D <Budget>", value: "₹5,000.00" },
    ]);
    expect(tbl).not.toContain("<pre>");
    expect(tbl).not.toContain("</pre>");
    expect(tbl).toContain("Topics: <b>5 / 5 Ready</b>");
    expect(tbl).toContain("R&amp;D &lt;Budget&gt;: <b>₹5,000.00</b>");

    const catTbl = swissCategoryTable([
      { category: "Entertainment", pct: 48, amount: "₹12,450.00" },
      { category: "Food", pct: 52, amount: "₹13,550.00" },
    ]);
    expect(catTbl).not.toContain("<pre>");
    expect(catTbl).toContain("• Entertainment — <b>₹12,450.00</b> <i>(48%)</i>");
    expect(catTbl).toContain("• Food — <b>₹13,550.00</b> <i>(52%)</i>");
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
    });
    expect(longOverview).toContain("<blockquote expandable>");
  });

  it("includes every active Wayfare command in /help under Telegram's 4096-char limit", () => {
    const help = renderHelpCard();
    expect(help.length).toBeLessThan(4096);
    expect(help).not.toContain("<blockquote>");

    const requiredCommands = [
      "/start",
      "/help",
      "/config",
      "/ledger",
      "/addbal",
      "/pocket",
      "/budget",
      "/today",
      "/month",
      "/recent",
      "/lent",
      "/owed",
      "/repaid",
      "/events",
      "/export",
      "/members",
      "/member add",
      "/member remove",
      "/member merge",
      "/deposit",
      "/pool",
      "/status",
      "/settle",
      "/report",
      "/mirror",
      "/add",
      "/remind",
      "/reminders",
      "/restore",
      "/wipe",
      "/hardwipe",
    ];
    for (const cmd of requiredCommands) {
      expect(help, `/help missing ${cmd}`).toContain(cmd);
    }
    expect(help).not.toContain("/track");
    expect(help).not.toContain("/tone");
    expect(help).not.toContain("/menu");
    expect(help).not.toContain("/settings");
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

    expect(EVENT_GROUP_BOT_COMMANDS.map((c) => c.command)).toEqual([
      "add",
      "dashboard",
      "pool",
      "settle",
      "report",
    ]);
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("add");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("dashboard");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("help");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("members");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("pool");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("lent");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("owed");
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toContain("repaid");
  });

  it("renders /config ready, panel, and relink cards cleanly without Command Menu sync or <pre> boxes", () => {
    const ready = renderConfigReadyCard("Wayfare Vault");
    expect(ready).toContain("Workspace Ready");
    expect(ready).toContain("Reminders");
    expect(ready).not.toContain("Command Menu");
    expect(ready).not.toContain("Voice Tone");
    expect(ready).not.toContain("<blockquote");
    expect(ready).not.toContain("<pre>");

    const panel = renderConfigPanelCard({
      chatTitle: "Wayfare Vault",
      chatId: "-1001234567890",
      topicsReadyCount: 5,
      dashboardPinned: true,
      dmDashboardPinned: true,
      remindersOn: true,
      iouRemindersOn: true,
      cadenceHours: 72,
      notice: "All 5 topics verified and synced.",
    });
    expect(panel).toContain("<b>⚙️ Settings</b> · <code>Wayfare Vault</code>");
    expect(panel).toContain("5 / 5 Ready");
    expect(panel).toContain("Supergroup &amp; DM Pinned");
    expect(panel).toContain("Every 3 Days");
    expect(panel).toContain("Splits ON · IOUs ON");
    expect(panel).toContain("All 5 topics verified and synced.");
    expect(panel).not.toContain("<blockquote");
    expect(panel).not.toContain("<pre>");

    const relink = renderConfigRelinkCard("Wayfare Vault", "-1001234567890");
    expect(relink).toContain("Relink Workspace Chat");
    expect(relink).toContain("-1001234567890");
    expect(relink).not.toContain("<blockquote");
  });

  it("wires quick navigation across Start, Event Status/Pool (owner vs. group), and Members", () => {
    const startKb = startActiveKeyboard();
    expect(startKb.inline_keyboard).toHaveLength(3);
    expect(allButtonLabels(startKb)).toEqual([
      "➕ Record Expense",
      "📒 Ledgers",
      "🎉 Active Events",
      "📅 Month Overview",
      "❓ Command Guide",
    ]);
    expect(startKb.inline_keyboard[0][0].callback_data).toBe(`${CB.REC_START}P`);
    expect(startKb.inline_keyboard[1][0].callback_data).toBe(CB.TRK_LIST);
    expect(startKb.inline_keyboard[2][1].callback_data).toBe(CB.OPEN_HELP);

    const ownerPoolKb = poolStatusKeyboard(9999, true);
    expect(ownerPoolKb.inline_keyboard).toHaveLength(3);
    expect(allButtonLabels(ownerPoolKb)).toEqual([
      "➕ Record Expense",
      "✅ Settlements",
      "⭐ Event Members",
      "📋 Overview Summary",
      "Refresh",
    ]);
    expect(ownerPoolKb.inline_keyboard[0][0].callback_data).toBe(`${CB.REC_START}E:9999`);
    expect(ownerPoolKb.inline_keyboard[1][1].callback_data).toBe(`${CB.NAV_MEMBERS}9999`);

    const groupPoolKb = poolStatusKeyboard(9999, false);
    expect(groupPoolKb.inline_keyboard).toHaveLength(3);
    expect(allButtonLabels(groupPoolKb)).toEqual([
      "➕ Record Expense",
      "✅ Settlements",
      "📋 Overview Summary",
      "Refresh",
    ]);
    expect(groupPoolKb.inline_keyboard[0][0].callback_data).toBe(`${CB.REC_START}E:9999`);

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

describe("Wayfare v3.9 Flat Slash-Command UX, Tap-to-Copy Entry Guides & 1-Step Back", () => {
  it("renders tap-to-copy Entry Guide syntax cards cleanly with HTML escaping and zero blockquotes", () => {
    const card = renderCommandSyntaxCard({
      command: "/lent",
      title: "Record Money Someone Owes You",
      syntax: "/lent <person> <amount> [reason] [cash|upi|card]",
      examples: ["/lent Jo 1500 flight tickets", "/lent @rahul 800 dinner cash"],
      note: "Tracked separately from your monthly personal spend.",
    });
    expect(card).toContain("Entry Guide</b> · <code>/lent</code>");
    expect(card).toContain("<code>/lent &lt;person&gt; &lt;amount&gt; [reason] [cash|upi|card]</code>");
    expect(card).toContain("<b>Tap to Copy</b>");
    expect(card).toContain("• <code>/lent Jo 1500 flight tickets</code>");
    expect(card).toContain("• <code>/lent @rahul 800 dinner cash</code>");
    expect(card).not.toContain("<blockquote");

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

  it("renders entry-focused two-tier /help Quick-Start and Full Guide with simple 1-step toggle", () => {
    const quick = renderHelpQuickCard();
    expect(quick.length).toBeLessThan(1500);
    expect(quick).toContain("Quick Start");
    expect(quick).toContain("/lent Jo 1500 tickets");
    expect(quick).toContain("/owed");
    expect(quick).toContain("/repaid Jo 500");
    expect(quick).toContain("/pocket 25000");
    expect(quick).toContain("/events");
    expect(quick).not.toContain("<blockquote");

    const quickKb = helpQuickKeyboard();
    expect(quickKb.inline_keyboard).toHaveLength(1);
    expect(allButtonLabels(quickKb)).toEqual(["❓ Expand Full Command Guide"]);
    expect(quickKb.inline_keyboard[0][0].callback_data).toBe(CB.OPEN_HELP_FULL);

    const fullKb = helpFullKeyboard();
    expect(fullKb.inline_keyboard).toHaveLength(1);
    expect(allButtonLabels(fullKb)).toEqual(["← Quick Start"]);
    expect(fullKb.inline_keyboard[0][0].callback_data).toBe(CB.OPEN_HELP);
  });

  it("curates a flat 24-command OWNER_BOT_COMMANDS menu (with /ledger) and streamlined v3.13 Settings & Dashboard keyboards", () => {
    const ownerCmds = OWNER_BOT_COMMANDS.map((c) => c.command);
    expect(ownerCmds).toEqual([
      "start",
      "add",
      "dashboard",
      "ledger",
      "today",
      "month",
      "lent",
      "owed",
      "repaid",
      "pocket",
      "budget",
      "events",
      "pool",
      "members",
      "deposit",
      "settle",
      "report",
      "mirror",
      "export",
      "reminders",
      "restore",
      "config",
      "remind",
      "help",
    ]);
    expect(ownerCmds).not.toContain("track");
    expect(ownerCmds).not.toContain("tone");
    expect(ownerCmds).not.toContain("menu");
    expect(ownerCmds).not.toContain("settings");
    expect(EVENT_GROUP_BOT_COMMANDS.map((c) => c.command)).toEqual([
      "add",
      "dashboard",
      "pool",
      "settle",
      "report",
    ]);

    const dashWithOwed = dashboardKeyboard(2, 3);
    expect(allButtonLabels(dashWithOwed)).toEqual([
      "➕ Record Expense",
      "📅 Month Overview",
      "🎉 Events (2)",
      "💵 Owed (3)",
      "📒 Ledgers",
      "Refresh",
      "📦 Export CSV",
    ]);

    const configKb = configReadyKeyboard();
    expect(configKb.inline_keyboard).toHaveLength(1);
    expect(allButtonLabels(configKb)).toEqual(["⚙️ Settings", "❓ Command Guide"]);
    expect(configKb.inline_keyboard[0][0].callback_data).toBe(CB.CFG_VIEW);
    expect(configKb.inline_keyboard[0][1].callback_data).toBe(CB.OPEN_HELP);

    const panelKb = configPanelKeyboard();
    expect(panelKb.inline_keyboard).toHaveLength(2);
    expect(allButtonLabels(panelKb)).toEqual([
      "Verify Topics",
      "🖥️ Re-pin Dashboards",
      "🔔 Reminders",
      "⚙️ Relink Chat",
    ]);
    expect(allButtonLabels(panelKb)).not.toContain("Sync / Menu");

    const relinkKb = configRelinkKeyboard();
    expect(relinkKb.inline_keyboard).toHaveLength(1);
    expect(allButtonLabels(relinkKb)).toEqual(["← Back to Settings"]);
    expect(relinkKb.inline_keyboard[0][0].callback_data).toBe(CB.CFG_VIEW);

    const balKb = balanceAddedKeyboard("BAL-7K9M2P4A", "UPI");
    expect(balKb.inline_keyboard).toHaveLength(1);
    expect(allButtonLabels(balKb)).toEqual(["Method: UPI ↻", "Undo"]);

    const repayUndoKb = iouRepaymentUndoKeyboard("ACT-99Z8Y7X6");
    expect(repayUndoKb.inline_keyboard).toHaveLength(2);
    expect(allButtonLabels(repayUndoKb)).toEqual(["Undo Repayment", "View Owed to You"]);
    expect(repayUndoKb.inline_keyboard[1][0].callback_data).toBe(CB.DASH_OWED);
  });

  it("renders interactive 3-step guided transaction draft cards with solid-block step progress and unified keyboards", () => {
    const step1 = renderTxDraftCard({
      scopeLabel: "Personal",
      step: "AMOUNT",
    });
    expect(step1).toContain("Record Expense");
    expect(step1).toContain("███░░░░░░░");
    expect(step1).toContain("Step 1/3 · Amount");
    expect(step1).not.toContain("<pre>");

    const step2 = renderTxDraftCard({
      scopeLabel: "#Goa2026",
      step: "PURPOSE",
      amountPaise: 45000,
      isEventGroup: true,
    });
    expect(step2).toContain("███████░░░");
    expect(step2).toContain("Step 2/3 · Purpose");
    expect(step2).toContain("₹450.00");
    expect(step2).toContain("reply directly to this card");

    const step3 = renderTxDraftCard({
      scopeLabel: "Personal",
      step: "METHOD",
      amountPaise: 45000,
      purpose: "Petrol",
      category: "Travel",
    });
    expect(step3).toContain("██████████");
    expect(step3).toContain("Step 3/3 · Payment Method");
    expect(step3).toContain("Petrol");
    expect(step3).toContain("Travel");

    const personalMethodKb = txDraftMethodKeyboard("DFT-12345678", "PERSONAL");
    expect(allButtonLabels(personalMethodKb)).toEqual([
      "UPI",
      "Cash",
      "Card",
      "Skip · Save as UPI",
      "← Back",
      "Cancel",
    ]);

    const eventMethodKb = txDraftMethodKeyboard("DFT-12345678", "EVENT");
    expect(allButtonLabels(eventMethodKb)).toEqual([
      "Pocket · UPI",
      "Pocket · Cash",
      "Pool · UPI",
      "Pool · Cash",
      "Skip · Save Default",
      "← Back",
      "Cancel",
    ]);
  });
});

describe("Wayfare v3.12 Pinned Line-1 Progress HUD, Periodic Reminders & Long-History Personal Trackers", () => {
  it("puts compact solid-block progress bars on Line 1 of every pinned dashboard so Telegram's pin bar renders them live", () => {
    expect(formatINRCompact(0)).toBe("₹0");
    expect(formatINRCompact(24000)).toBe("₹240");
    expect(formatINRCompact(150000)).toBe("₹1.5k");
    expect(formatINRCompact(1500000)).toBe("₹15k");
    expect(formatINRCompact(12500000)).toBe("₹1.3L");

    const dash = renderMonthlyDashboardCard({
      yearMonth: "2026-12",
      pocketPaise: 2500000,
      spendCapPaise: 2500000,
      personalPaise: 1500000,
      personalCount: 12,
      tripSharePaise: 0,
      activeTripsCount: 0,
      daysLeft: 18,
      topCategories: [],
    });
    const dashLine1 = dash.split("\n")[0].replace(/<[^>]+>/g, "");
    expect(dashLine1).toContain("██████░░░░ 60%");
    expect(dashLine1).toContain("₹15k/₹25k");
    expect(dashLine1.length).toBeLessThanOrEqual(45);

    const poolCard = renderPoolStatusCard({
      eventId: 1,
      tag: "#Goa2026",
      targetBudget: 2000000,
      totalSpent: 1200000,
      totalDeposited: 1000000,
      depositedUpi: 1000000,
      depositedCash: 0,
      kittySpent: 500000,
      kittySpentUpi: 500000,
      kittySpentCash: 0,
      upiLeft: 500000,
      cashLeft: 0,
      remainingLiquidity: 500000,
      custodianName: "@nachoo",
      memberNames: ["@nachoo", "Jo"],
      ledgerVersion: 2,
    });
    const poolLine1 = poolCard.split("\n")[0].replace(/<[^>]+>/g, "");
    expect(poolLine1).toContain("██████░░░░ 60%");
    expect(poolLine1).toContain("#Goa2026");

    const tracker: PersonalTrackerRecord = {
      id: 7,
      tag: "#Doctor",
      name: "Doctor",
      thread_id: 90,
      dashboard_message_id: 210,
      target_budget_paise: 5000000,
      include_in_monthly: 1,
      status: "ACTIVE",
      created_at: "2026-10-01 09:00:00",
      updated_at: "2026-10-01 09:00:00",
    };
    const trackerDash = renderTrackerDashboardCard({
      tracker,
      totalPaise: 3000000,
      thisMonthPaise: 500000,
      entryCount: 6,
      firstDate: "2026-10-02",
      lastDate: "2026-12-13",
      recentEntries: [
        {
          id: "TX-DOC00001",
          expense_date: "2026-12-13",
          category: "Health",
          description: "Cardiology follow-up",
          amount_paise: 150000,
          payment_method: "UPI",
          has_receipt: true,
        },
      ],
    });
    const trackerLine1 = trackerDash.split("\n")[0].replace(/<[^>]+>/g, "");
    expect(trackerLine1).toContain("██████░░░░ 60%");
    expect(trackerLine1).toContain("#Doctor");
    expect(trackerDash).toContain("Cardiology follow-up");
    expect(trackerDash).toContain("Receipt");
    expect(trackerDash).not.toContain("<pre>");
  });

  it("renders redesigned zero-<pre> Reminders Settings and actionable IOU / Manual Reminder cards", () => {
    expect(formatCadenceLabel(0)).toBe("Off");
    expect(formatCadenceLabel(24)).toBe("Daily");
    expect(formatCadenceLabel(72)).toBe("Every 3 Days");
    expect(formatCadenceLabel(168)).toBe("Weekly");

    const settingsCard = renderRemindersSettingsCard({
      cadenceHours: 72,
      splitNudgesOn: true,
      iouRemindersOn: true,
      isPinnedInTopic: true,
      notice: "Saved.",
    });
    expect(settingsCard).toContain("🔔 Reminder Management");
    expect(settingsCard).toContain("Every 3 Days");
    expect(settingsCard).toContain("Pinned in #Reminders");
    expect(settingsCard).not.toContain("<pre>");

    const settingsKb = remindersSettingsKeyboard({
      cadenceHours: 72,
      splitNudgesOn: true,
      iouRemindersOn: false,
      includeBackToConfig: true,
    });
    expect(settingsKb.inline_keyboard[0].map((b) => b.text)).toEqual(["Off", "Daily", "• 3 Days", "Weekly"]);
    expect(allButtonLabels(settingsKb)).toContain("IOUs: OFF ↻");
    expect(allButtonLabels(settingsKb)).toContain("Splits: ON ↻");
    expect(allButtonLabels(settingsKb)).toContain("Pin in #Reminders");
    expect(allButtonLabels(settingsKb)).toContain("Check Due Now");
    expect(allButtonLabels(settingsKb)).toContain("← Back to Settings");

    const iouRemCard = renderIouReminderCard({
      iou: {
        id: "IOU-AB12CD34",
        person_key: "hashim",
        person_label: "Hashim",
        amount_paise: 500000,
        paid_paise: 200000,
        payment_method: "UPI",
        note: "Flight tickets",
        lent_date: "2026-12-01",
        status: "OPEN",
        settled_at: null,
        created_at: "2026-12-01 10:00:00",
      },
      cadenceHours: 72,
      isPeriodic: true,
    });
    expect(iouRemCard).toContain("Collection Reminder");
    expect(iouRemCard).toContain("₹3,000.00");
    expect(iouRemCard).toContain("████░░░░░░");
    expect(iouRemCard).toContain("Every 3 Days");
    expect(iouRemCard).not.toContain("<pre>");

    const manualCard = renderManualReminderCard({
      title: "Pay electricity bill",
      amountPaise: 240000,
      cadenceHours: 24,
      isPeriodic: true,
    });
    expect(manualCard).toContain("Pay electricity bill");
    expect(manualCard).toContain("₹2,400.00");
    expect(manualCard).not.toContain("<pre>");

    expect(renderReminderResolvedCard({ title: "Pay electricity bill", amountPaise: 240000 })).toContain("Reminder Resolved");
    expect(renderReminderSnoozedCard({ title: "Collect from Hashim", amountPaise: 300000, snoozeDays: 3 })).toContain("Reminder Snoozed");
  });

  it("supports Long-Term Ledgers tag normalization, overview/created cards, CSV export, and solo-topic conversion", () => {
    expect(normalizeTrackerTag("Doctor Visits")).toEqual({ tag: "#DoctorVisits", name: "Doctor Visits" });
    expect(normalizeTrackerTag("#advocate")).toEqual({ tag: "#Advocate", name: "advocate" });

    expect(renderTrackersOverviewCard([])).toContain("/ledger new Doctor");

    const tracker: PersonalTrackerRecord = {
      id: 3,
      tag: "#Advocate",
      name: "Advocate",
      thread_id: null,
      dashboard_message_id: null,
      target_budget_paise: 0,
      include_in_monthly: 0,
      status: "ACTIVE",
      created_at: "2026-11-01 00:00:00",
      updated_at: "2026-11-01 00:00:00",
    };

    const overview = renderTrackersOverviewCard([
      { ...tracker, total_paise: 1500000, entry_count: 3, last_entry_date: "2026-12-10" },
    ]);
    expect(overview).toContain("📒 Long-Term Ledgers");
    expect(overview).toContain("#Advocate");
    expect(overview).toContain("₹15,000.00");

    const created = renderTrackerCreatedCard({ tracker, hasSoloTopic: false });
    expect(created).toContain("📒 Long-Term Ledger Ready");
    expect(created).toContain("Tracked Separately");

    const csv = buildTrackerCsv("#Advocate", [
      {
        id: "TX-ADV00001",
        expense_date: "2026-12-10",
        category: "Other",
        description: "Court filing fee",
        amount_paise: 500000,
        payment_method: "UPI",
        has_receipt: true,
      },
    ]);
    expect(csv).toContain("ID,Date,Ledger,Category,Description,Method,Receipt,Amount (INR)");
    expect(csv).toContain("#Advocate");
    expect(csv).toContain("5000.00");
    expect(csv).toContain("Yes");

    const topicKb = topicOnboardingKeyboard(42, 9999);
    expect(allButtonLabels(topicKb)).toContain("📒 Switch to Long-Term Ledger");
  });
});

describe("Wayfare v3.14 Ledger Management Menus & Transaction Routing UI", () => {
  const sampleLedger: PersonalTrackerRecord = {
    id: 7,
    tag: "#Doctor",
    name: "Doctor",
    thread_id: 90,
    dashboard_message_id: 210,
    target_budget_paise: 5000000,
    include_in_monthly: 1,
    status: "ACTIVE",
    created_at: "2026-10-01 09:00:00",
    updated_at: "2026-10-01 09:00:00",
  };

  it("shows Ledger routing button on saved personal slips and Step-3 guided drafts", () => {
    const unlinkedSlipKb = personalSlipKeyboard("TX-11111111", "UPI");
    expect(allButtonLabels(unlinkedSlipKb)).toContain("📒 Ledger");

    const linkedSlipKb = personalSlipKeyboard("TX-11111111", "UPI", null, "#Doctor");
    expect(allButtonLabels(linkedSlipKb)).toContain("📒 #Doctor");

    const slipPicker = txLedgerPickerKeyboard("TX-11111111", [sampleLedger], 7);
    expect(allButtonLabels(slipPicker)).toContain("• #Doctor");
    expect(allButtonLabels(slipPicker)).toContain("Personal Only (Unlink)");
    expect(allButtonLabels(slipPicker)).toContain("← Back");

    const draftMethodWithLedger = txDraftMethodKeyboard("DFT-12345678", "PERSONAL", {
      showLedgerButton: true,
      currentLedgerTag: "#Doctor",
    });
    expect(allButtonLabels(draftMethodWithLedger)).toContain("📒 Ledger: #Doctor ▾");

    const draftMethodUnlinked = txDraftMethodKeyboard("DFT-12345678", "PERSONAL", {
      showLedgerButton: true,
      currentLedgerTag: null,
    });
    expect(allButtonLabels(draftMethodUnlinked)).toContain("📒 Ledger: Personal ▾");

    const draftPicker = txDraftLedgerPickerKeyboard("DFT-12345678", [sampleLedger], 7);
    expect(allButtonLabels(draftPicker)).toContain("• #Doctor");
    expect(allButtonLabels(draftPicker)).toContain("Personal (No Ledger)");
  });

  it("renders zero-<pre> History, Budget, Archive/Restore, and Prompt cards cleanly", () => {
    const summary = {
      tracker: sampleLedger,
      totalPaise: 3000000,
      thisMonthPaise: 150000,
      entryCount: 12,
      firstDate: "2026-10-01",
      lastDate: "2026-12-13",
      recentEntries: [],
    };

    const historyCard = renderTrackerHistoryCard({
      tracker: sampleLedger,
      entries: [
        {
          id: "TX-DOC00001",
          expense_date: "2026-12-13",
          category: "Health",
          description: "Cardiology checkup",
          amount_paise: 150000,
          payment_method: "UPI",
          has_receipt: true,
        },
      ],
      totalCount: 12,
      totalPaise: 3000000,
      page: 1,
      totalPages: 2,
    });
    expect(historyCard).toContain("📜 History");
    expect(historyCard).toContain("Page 1 of 2");
    expect(historyCard).toContain("Cardiology checkup");
    expect(historyCard).not.toContain("<pre>");

    const budgetCard = renderTrackerBudgetCard(summary);
    expect(budgetCard).toContain("💸 Ledger Budget");
    expect(budgetCard).toContain("₹50,000.00");
    expect(budgetCard).toContain("Entries: <b>12</b>");
    expect(budgetCard).not.toContain("<pre>");

    const archiveConfirm = renderTrackerArchiveConfirmCard(summary);
    expect(archiveConfirm).toContain("Archive Ledger?");
    expect(archiveConfirm).toContain("Entries: <b>12</b>");
    expect(archiveConfirm).not.toContain("<pre>");

    const archivedList = renderArchivedTrackersCard([
      {
        ...sampleLedger,
        status: "ARCHIVED",
        total_paise: 3000000,
        entry_count: 12,
        last_entry_date: "2026-12-13",
      },
    ]);
    expect(archivedList).toContain("🗄️ Archived Ledgers");
    expect(archivedList).toContain("#Doctor");
    expect(archivedList).not.toContain("<pre>");

    const archivedDetail = renderArchivedTrackerDetailCard({
      tracker: { ...sampleLedger, status: "ARCHIVED" },
      totalPaise: 3000000,
      thisMonthPaise: 150000,
      entryCount: 12,
      firstDate: "2026-10-01",
      lastDate: "2026-12-13",
      recentEntries: [],
    });
    expect(archivedDetail).toContain("🗄️ Archived Ledger");
    expect(archivedDetail).toContain("Restore to bring #Doctor back");
    expect(archivedDetail).not.toContain("<pre>");

    expect(renderLedgerCreatePromptCard()).toContain("➕ New Long-Term Ledger");
    expect(renderLedgerBudgetPromptCard(sampleLedger, 3000000)).toContain("💸 Custom Budget");
  });
});


