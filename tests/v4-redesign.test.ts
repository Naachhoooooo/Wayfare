import { describe, expect, it, vi } from "vitest";
import { EVENT_GROUP_BOT_COMMANDS, OWNER_BOT_COMMANDS } from "../src/config/commands";
import { CB } from "../src/config/constants";
import { parseExpenseString } from "../src/domain/parser";
import { logAuditEvent } from "../src/services/audit";
import { TelegramClient } from "../src/services/telegram";
import {
  EventMirrorRecord,
  EventRecord,
  ParticipantRecord,
  PersonalIouRecord,
  PersonalTrackerRecord,
  SettlementRecord,
  WorkspaceConfig,
} from "../src/types/domain";
import { Env } from "../src/types/env";
import { InlineKeyboardMarkup } from "../src/types/telegram";
import {
  renderBalancesHubCard,
  renderHelpCard,
  renderHelpQuickCard,
  renderMirrorActiveCard,
  renderMirrorHubCard,
  renderMirrorPauseNotice,
  renderMirrorUnlinkConfirmCard,
  renderMonthlyDashboardCard,
  renderPendingEditAckCard,
  renderPendingEditApprovalCard,
  renderStartCard,
  renderTrackerDeleteConfirmCard,
  renderTrackerDeletedCard,
  renderTrackerDetachConfirmCard,
  renderTrackerDetachedCard,
  renderTrackerManageCard,
  renderTxEditMenuCard,
  renderTxEditPromptCard,
} from "../src/ui/cards";
import {
  activeEventsKeyboard,
  adjustmentOwnerKeyboard,
  archivedTrackerDetailKeyboard,
  archivedTrackersKeyboard,
  auditRestoreKeyboard,
  AuditUndoCode,
  auditUndoKeyboard,
  balanceAddedKeyboard,
  balancesHubKeyboard,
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
  mirrorHubKeyboard,
  mirrorPairingKeyboard,
  mirrorUnlinkConfirmKeyboard,
  optInRestoreKeyboard,
  owedPickerKeyboard,
  payerPickerKeyboard,
  periodSummaryKeyboard,
  personalSlipKeyboard,
  poolStatusKeyboard,
  promptCancelKeyboard,
  receiptJumpKeyboard,
  receiptPopupCloseKeyboard,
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
  trackerDeleteConfirmKeyboard,
  trackerDetachConfirmKeyboard,
  trackerHistoryKeyboard,
  trackerManageKeyboard,
  trackersOverviewKeyboard,
  tripReportKeyboard,
  tripSlipMirrorKeyboard,
  tripSlipOwnerKeyboard,
  txDraftAmountKeyboard,
  txDraftLedgerPickerKeyboard,
  txDraftMethodKeyboard,
  txDraftPurposeKeyboard,
  txEditApprovalKeyboard,
  txEditCategoryKeyboard,
  txEditFieldKeyboard,
  txEditPendingAckKeyboard,
  txLedgerPickerKeyboard,
  undoWipeKeyboard,
} from "../src/ui/keyboards";

const EMOJI_PATTERN = /\p{Extended_Pictographic}|\p{Emoji_Presentation}/u;

const sampleEvent: EventRecord = {
  id: 101,
  tag: "#Goa2026",
  name: "Goa2026",
  thread_id: 11,
  custodian_participant_id: 1,
  target_budget_paise: 5000000,
  ledger_version: 2,
  status: "ACTIVE",
  last_kitty_alert_at: null,
};

const sampleMirrorLive: EventMirrorRecord = {
  id: 1,
  event_id: 101,
  mirror_chat_id: "-1001234567890",
  mirror_title: "Goa Gang",
  mode: "COLLAB",
  is_paused: 0,
  is_active: 1,
  last_notice_msg_id: null,
  last_notice_at: null,
};

const sampleMirrorPaused: EventMirrorRecord = {
  ...sampleMirrorLive,
  mode: "READ_ONLY",
  is_paused: 1,
};

const sampleTracker: PersonalTrackerRecord = {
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

const sampleIou: PersonalIouRecord = {
  id: "IOU-AB12CD34",
  person_key: "jo",
  person_label: "Jo",
  amount_paise: 150000,
  paid_paise: 0,
  payment_method: "UPI",
  note: "Tickets",
  lent_date: "2026-12-13",
  status: "OPEN",
  settled_at: null,
  created_at: "2026-12-13 10:00:00",
};

const sampleMember: ParticipantRecord = {
  id: 1,
  event_id: 101,
  kind: "USER",
  user_id: 10,
  display_name: "@nachoo",
  alias: "nachoo",
  is_active: 1,
  mute_reminders: 0,
  last_reminded_at: null,
};

const sampleTransfer: SettlementRecord = {
  id: "SET-77B2D4M9",
  event_id: 101,
  event_tag: "#Goa2026",
  from_participant_id: 2,
  from_label: "Viz",
  to_participant_id: 1,
  to_label: "@nachoo",
  amount_paise: 240000,
  status: "OPEN",
  ledger_version: 2,
  is_muted: 0,
  settled_at: null,
  created_at: "2026-12-14 00:00:00",
};

describe("Wayfare v4.0.0 — Zero-Emoji Inline Buttons & 64-Byte Callback Discipline", () => {
  it("verifies ZERO emojis and <= 64 UTF-8 byte callback_data across every exported keyboard builder", () => {
    const allUndoCodes: AuditUndoCode[] = [
      "TX",
      "BAL",
      "IOU",
      "IR",
      "DEP",
      "SWP",
      "ADJ",
      "SET",
      "TKC",
      "TKA",
      "ACT",
    ];

    const boards: [string, InlineKeyboardMarkup][] = [
      ["startActiveKeyboard()", startActiveKeyboard()],
      ["startActiveKeyboard(counts)", startActiveKeyboard({ activeEventsCount: 2, ledgersCount: 3, owedOpenCount: 1 })],
      ["dashboardKeyboard(0,0)", dashboardKeyboard(0, 0)],
      ["dashboardKeyboard(2,3)", dashboardKeyboard(2, 3)],
      ["balancesHubKeyboard", balancesHubKeyboard()],
      ["promptCancelKeyboard", promptCancelKeyboard("ACT-12345678")],
      ["activeEventsKeyboard", activeEventsKeyboard([sampleEvent])],
      ["periodSummaryKeyboard", periodSummaryKeyboard()],
      ["helpQuickKeyboard", helpQuickKeyboard()],
      ["helpFullKeyboard", helpFullKeyboard()],
      ["configReadyKeyboard", configReadyKeyboard()],
      ["configPanelKeyboard", configPanelKeyboard()],
      ["configRelinkKeyboard", configRelinkKeyboard()],
      ["configFailedKeyboard", configFailedKeyboard("-1001234567890")],
      ["remindersSettingsKeyboard(back)", remindersSettingsKeyboard({ cadenceHours: 72, splitNudgesOn: true, iouRemindersOn: false, includeBackToConfig: true })],
      ["remindersSettingsKeyboard(home)", remindersSettingsKeyboard({ cadenceHours: 0, splitNudgesOn: false, iouRemindersOn: true, includeBackToConfig: false })],
      ["balanceAddedKeyboard", balanceAddedKeyboard("BAL-12345678", "UPI")],
      ["budgetUndoKeyboard", budgetUndoKeyboard("ACT-12345678")],
      ["personalSlipKeyboard(off)", personalSlipKeyboard("TX-12345678", "UPI", null, null, false)],
      ["personalSlipKeyboard(on+rcpt)", personalSlipKeyboard("TX-12345678", "CARD", "https://t.me/c/1/2", "#Doctor", true)],
      ["txLedgerPickerKeyboard", txLedgerPickerKeyboard("TX-12345678", [sampleTracker], 7)],
      ["tripSlipOwnerKeyboard(personal)", tripSlipOwnerKeyboard({ txId: "TX-12345678", payerLabel: "Jo", paymentSource: "PERSONAL", paymentMethod: "UPI", receiptUrl: "https://t.me/c/1/2" })],
      ["tripSlipOwnerKeyboard(kitty)", tripSlipOwnerKeyboard({ txId: "TX-12345678", payerLabel: "Jo", paymentSource: "KITTY", paymentMethod: "CASH" })],
      ["tripSlipOwnerKeyboard(pending)", tripSlipOwnerKeyboard({ txId: "TX-12345678", payerLabel: "Jo", paymentSource: "PERSONAL", paymentMethod: "UPI", pendingApproval: true })],
      ["tripSlipMirrorKeyboard(collab)", tripSlipMirrorKeyboard({ txId: "TX-12345678", hasReceipt: true, paymentSource: "PERSONAL", paymentMethod: "UPI", canRequestEdit: true })],
      ["tripSlipMirrorKeyboard(readonly)", tripSlipMirrorKeyboard({ txId: "TX-12345678", hasReceipt: false, canRequestEdit: false })],
      ["txEditFieldKeyboard", txEditFieldKeyboard("TX-12345678")],
      ["txEditCategoryKeyboard", txEditCategoryKeyboard("TX-12345678")],
      ["txEditApprovalKeyboard", txEditApprovalKeyboard("ACT-12345678")],
      ["txEditPendingAckKeyboard", txEditPendingAckKeyboard("ACT-12345678")],
      ["txDraftAmountKeyboard", txDraftAmountKeyboard("DFT-12345678")],
      ["txDraftPurposeKeyboard", txDraftPurposeKeyboard("DFT-12345678")],
      ["txDraftMethodKeyboard(PERSONAL,off)", txDraftMethodKeyboard("DFT-12345678", "PERSONAL", { showLedgerButton: true, currentLedgerTag: "#Doctor", alreadyPaid: false })],
      ["txDraftMethodKeyboard(PERSONAL,on)", txDraftMethodKeyboard("DFT-12345678", "PERSONAL", { showLedgerButton: true, currentLedgerTag: null, alreadyPaid: true })],
      ["txDraftMethodKeyboard(EVENT)", txDraftMethodKeyboard("DFT-12345678", "EVENT")],
      ["txDraftLedgerPickerKeyboard", txDraftLedgerPickerKeyboard("DFT-12345678", [sampleTracker], 7)],
      ["categoryPickerKeyboard", categoryPickerKeyboard("TX-12345678")],
      ["payerPickerKeyboard", payerPickerKeyboard("TX-12345678", [sampleMember])],
      ["membersPanelKeyboard(true)", membersPanelKeyboard(101, true)],
      ["membersPanelKeyboard(false)", membersPanelKeyboard(101, false)],
      ["retroSplitKeyboard", retroSplitKeyboard("ACT-12345678")],
      ["depositOwnerKeyboard", depositOwnerKeyboard("DEP-12345678", "UPI")],
      ["swapOwnerKeyboard", swapOwnerKeyboard("SWP-12345678")],
      ["adjustmentOwnerKeyboard", adjustmentOwnerKeyboard("ADJ-12345678")],
      ...allUndoCodes.map((code): [string, InlineKeyboardMarkup] => [
        `auditUndoKeyboard(${code})`,
        auditUndoKeyboard(code, "TX-12345678"),
      ]),
      ["auditRestoreKeyboard(TX)", auditRestoreKeyboard("TX", "TX-12345678")],
      ["auditRestoreKeyboard(BAL)", auditRestoreKeyboard("BAL", "BAL-12345678")],
      ["auditRestoreKeyboard(IOU)", auditRestoreKeyboard("IOU", "IOU-12345678")],
      ["expenseShortfallKeyboard", expenseShortfallKeyboard({ token: "ACT-12345678", shortfallPaise: 50000, custodianId: 1, custodianName: "@nachoo" })],
      ["swapShortfallKeyboard", swapShortfallKeyboard("ACT-12345678", 50000, "UPI")],
      ["shortfallMemberPickerKeyboard", shortfallMemberPickerKeyboard("ACT-12345678", [sampleMember], false)],
      ["confirmKeyboard", confirmKeyboard("ACT-12345678", "Confirm Action")],
      ["undoWipeKeyboard", undoWipeKeyboard(101)],
      ["poolStatusKeyboard(owner)", poolStatusKeyboard(101, true)],
      ["poolStatusKeyboard(group)", poolStatusKeyboard(101, false)],
      ["settlementOverviewKeyboard", settlementOverviewKeyboard(101, true, true)],
      ["settlementsPickerKeyboard", settlementsPickerKeyboard({ eventId: 101, transfers: [sampleTransfer], page: 1 }).markup],
      ["individualSettlementKeyboard", individualSettlementKeyboard({ settlementId: sampleTransfer.id, eventId: 101, amountPaise: 240000, isMuted: false, page: 1 })],
      ["splitDetailClearedKeyboard", splitDetailClearedKeyboard({ settlementId: sampleTransfer.id, eventId: 101, includeBack: true, isOwnerContext: true })],
      ["tripReportKeyboard", tripReportKeyboard(101, true)],
      ["mirrorHubKeyboard", mirrorHubKeyboard([{ event: sampleEvent, mirror: sampleMirrorLive }, { event: { ...sampleEvent, id: 102, tag: "#Dinner" }, mirror: null }])],
      ["mirrorPairingKeyboard", mirrorPairingKeyboard({ token: "MIR-12345678", mode: "COLLAB", botUsername: "wayfare_bot", includeBackToHub: true })],
      ["mirrorActiveKeyboard(live)", mirrorActiveKeyboard(101, "COLLAB", false, true)],
      ["mirrorActiveKeyboard(paused)", mirrorActiveKeyboard(101, "READ_ONLY", true, true)],
      ["mirrorUnlinkConfirmKeyboard", mirrorUnlinkConfirmKeyboard(101)],
      ["receiptVerifyKeyboard", receiptVerifyKeyboard("ACT-12345678")],
      ["receiptPopupCloseKeyboard", receiptPopupCloseKeyboard()],
      ["receiptJumpKeyboard", receiptJumpKeyboard("https://t.me/c/1/2")],
      ["topicOnboardingKeyboard", topicOnboardingKeyboard(11, 101)],
      ["topicClosedKeyboard", topicClosedKeyboard(101)],
      ["splitReminderKeyboard", splitReminderKeyboard(sampleTransfer.id, 240000, false)],
      ["iouReminderKeyboard", iouReminderKeyboard({ reminderId: 1, iouId: sampleIou.id, remainingPaise: 150000 })],
      ["manualReminderKeyboard", manualReminderKeyboard(1)],
      ["optInRestoreKeyboard", optInRestoreKeyboard()],
      ["iouRecordedKeyboard", iouRecordedKeyboard(sampleIou)],
      ["owedPickerKeyboard", owedPickerKeyboard({ ious: [sampleIou], page: 1 }).markup],
      ["iouPersonDetailKeyboard", iouPersonDetailKeyboard({ personKey: "jo", ious: [sampleIou, { ...sampleIou, id: "IOU-99999999" }], page: 1 })],
      ["individualIouKeyboard", individualIouKeyboard(sampleIou, 1)],
      ["iouClearedKeyboard", iouClearedKeyboard(sampleIou.id, 1)],
      ["iouRepaymentUndoKeyboard", iouRepaymentUndoKeyboard("ACT-12345678")],
      ["trackersOverviewKeyboard", trackersOverviewKeyboard([{ ...sampleTracker, total_paise: 150000 }], 2)],
      ["trackerDashboardKeyboard", trackerDashboardKeyboard(sampleTracker, true)],
      ["trackerManageKeyboard", trackerManageKeyboard(7)],
      ["trackerHistoryKeyboard", trackerHistoryKeyboard({ trackerId: 7, page: 1, totalPages: 2 })],
      ["trackerBudgetKeyboard", trackerBudgetKeyboard(sampleTracker)],
      ["trackerArchiveConfirmKeyboard", trackerArchiveConfirmKeyboard(7)],
      ["trackerDetachConfirmKeyboard", trackerDetachConfirmKeyboard(7)],
      ["trackerDeleteConfirmKeyboard", trackerDeleteConfirmKeyboard(7)],
      ["archivedTrackersKeyboard", archivedTrackersKeyboard([{ ...sampleTracker, status: "ARCHIVED", total_paise: 150000 }])],
      ["archivedTrackerDetailKeyboard", archivedTrackerDetailKeyboard(7)],
      ["ledgerPromptCancelKeyboard", ledgerPromptCancelKeyboard("ACT-12345678")],
    ];

    for (const [name, markup] of boards) {
      for (const row of markup.inline_keyboard) {
        for (const btn of row) {
          expect(
            EMOJI_PATTERN.test(btn.text),
            `Button "${btn.text}" in ${name} contains a forbidden emoji`
          ).toBe(false);
          if (btn.callback_data) {
            const bytes = new TextEncoder().encode(btn.callback_data).length;
            expect(
              bytes,
              `callback_data "${btn.callback_data}" in ${name} exceeded 64B (${bytes}B)`
            ).toBeLessThanOrEqual(64);
          }
        }
      }
    }
  });
});

describe("Wayfare v4.0.0 — Already-Paid Expenses, Enriched Start & Balances Hub", () => {
  it("parses already-paid natural-language keywords without false positives on '@jo paid'", () => {
    const r1 = parseExpenseString("300 cab already paid");
    expect(r1.isExpenseCandidate).toBe(true);
    expect(r1.alreadyPaid).toBe(true);
    expect(r1.amountPaise).toBe(30000);
    expect(r1.description.toLowerCase()).not.toContain("already");

    const r2 = parseExpenseString("already paid 450 fuel");
    expect(r2.isExpenseCandidate).toBe(true);
    expect(r2.alreadyPaid).toBe(true);
    expect(r2.amountPaise).toBe(45000);

    const r3 = parseExpenseString("250 lunch paid already");
    expect(r3.alreadyPaid).toBe(true);

    const r4 = parseExpenseString("1200 doctor prepaid");
    expect(r4.alreadyPaid).toBe(true);

    const r5 = parseExpenseString("500 groceries prior");
    expect(r5.alreadyPaid).toBe(true);

    // Must NOT falsely treat "@jo paid" event payer syntax as alreadyPaid
    const eventPayer = parseExpenseString("1800 dinner @jo paid");
    expect(eventPayer.isExpenseCandidate).toBe(true);
    expect(eventPayer.alreadyPaid).toBe(false);
    expect(eventPayer.payerAlias).toBe("jo");
  });

  it("counts already-paid expenses in spend totals while skipping pocket/budget balance deduction", () => {
    // Pocket ₹10,000; Personal ₹4,000 of which ₹1,000 is already_paid -> deducted = ₹3,000 -> Pocket Left = ₹7,000
    const dash = renderMonthlyDashboardCard({
      yearMonth: "2026-12",
      pocketPaise: 1000000,
      spendCapPaise: 0,
      personalPaise: 400000,
      personalCount: 5,
      alreadyPaidPaise: 100000,
      alreadyPaidCount: 2,
      tripSharePaise: 0,
      activeTripsCount: 0,
      daysLeft: 10,
      topCategories: [],
    });
    expect(dash).toContain("Already Paid (2): <b>₹1,000.00 (skip)</b>");
    expect(dash).toContain("Balance Left: <b>₹7,000.00</b>");
    expect(dash).toContain("Safe Daily: <b>₹700.00/d</b>");

    const home = renderStartCard(true, {
      yearMonth: "2026-12",
      pocketPaise: 1000000,
      spendCapPaise: 800000,
      personalPaise: 400000,
      personalCount: 5,
      alreadyPaidPaise: 100000,
      alreadyPaidCount: 2,
      tripSharePaise: 50000,
      activeEventsCount: 1,
      activeLedgersCount: 2,
      owedToYouPaise: 150000,
      owedOpenCount: 1,
      linkedMirrorsCount: 1,
      daysLeft: 10,
    });
    expect(home).toContain("Already Paid (2): <b>₹1,000.00 (skip)</b>");
    // Budget ₹8,000 - (₹4,500 - ₹1,000) = ₹4,500 remaining
    expect(home).toContain("Budget Left: <b>₹4,500.00</b>");
    expect(home).toContain("Active Hubs: <b>2 ledgers · 1 mirrors</b>");

    const balHub = renderBalancesHubCard({
      yearMonth: "2026-12",
      pocketPaise: 1000000,
      spendCapPaise: 800000,
      totalSpentPaise: 400000,
      alreadyPaidPaise: 100000,
      topupsPaise: 200000,
      topupsCount: 1,
      categoryCaps: [{ category: "Food", cap_paise: 300000 }],
    });
    expect(balHub).toContain("<b>💰 Balances</b>");
    expect(balHub).toContain("Monthly Balance: <b>₹10,000.00</b>");
    expect(balHub).toContain("Pocket Money (1): <b>+₹2,000.00</b>");
    expect(balHub).toContain("Balance Left: <b>₹7,000.00</b>");
    expect(balHub).toContain("Already Paid: <b>₹1,000.00 (skip)</b>");
    expect(balHub).toContain("Food: ₹3,000.00");

    const balKbLabels = balancesHubKeyboard().inline_keyboard.flat().map((b) => b.text);
    expect(balKbLabels).toEqual([
      "Set Monthly Balance",
      "+ Add Pocket Money",
      "Monthly Budget",
      "Category Budget",
      "← Home",
    ]);
  });
});

describe("Wayfare v4.1.0 — Curated 11-Command Menu, Complete /help, Ledger Management & Mirror Manager", () => {
  it("enforces the exact 11-command manual BotFather menu, zero setMyCommands API calls, and full /help coverage", () => {
    expect(OWNER_BOT_COMMANDS).toHaveLength(11);
    expect(OWNER_BOT_COMMANDS.map((c) => c.command)).toEqual([
      "start",
      "add",
      "dashboard",
      "balances",
      "ledger",
      "owed",
      "events",
      "mirror",
      "reminders",
      "config",
      "help",
    ]);
    expect(EVENT_GROUP_BOT_COMMANDS).toHaveLength(5);
    expect("setMyCommands" in TelegramClient.prototype).toBe(false);

    const quickHelp = renderHelpQuickCard();
    const fullHelp = renderHelpCard();
    expect(fullHelp.length).toBeLessThan(4096);

    for (const spec of OWNER_BOT_COMMANDS) {
      expect(quickHelp).toContain(`/${spec.command}`);
      expect(fullHelp).toContain(`/${spec.command}`);
      expect(fullHelp).toContain(`${spec.command} - ${spec.description.replace(/&/g, "&amp;")}`);
    }

    for (const shortcut of [
      "/balance",
      "/pocket",
      "/addbal",
      "/budget",
      "/today",
      "/month",
      "/recent",
      "/export",
      "/lent",
      "/repaid",
      "/pool",
      "/status",
      "/deposit",
      "/settle",
      "/report",
      "/members",
      "/member add",
      "/member remove",
      "/member merge",
      "/wipe",
      "/hardwipe",
      "/remind",
      "/restore",
    ]) {
      expect(fullHelp).toContain(shortcut);
    }
  });

  it("renders Ledger Manage, Soft Detach, and two-option Delete confirmation cards cleanly", () => {
    const summary = {
      tracker: sampleTracker,
      totalPaise: 300000,
      thisMonthPaise: 150000,
      entryCount: 4,
      firstDate: "2026-10-01",
      lastDate: "2026-12-13",
      recentEntries: [],
    };
    expect(renderTrackerManageCard(summary)).toContain("Soft Detach");
    expect(renderTrackerDetachConfirmCard(summary)).toContain("4 (as Personal)");
    expect(renderTrackerDeleteConfirmCard(summary)).toContain("Detach Entries &amp; Delete Ledger");
    expect(renderTrackerDetachedCard({ tag: "#Doctor", detachedCount: 4, detachedTotalPaise: 300000 })).toContain("Undo on the entry in #Audit Log");
    expect(renderTrackerDeletedCard({ tag: "#Doctor", mode: "KEEP_ENTRIES", affectedCount: 4, affectedTotalPaise: 300000 })).toContain("4 kept as Personal");
    expect(renderTrackerDeletedCard({ tag: "#Doctor", mode: "DELETE_ENTRIES", affectedCount: 4, affectedTotalPaise: 300000 })).toContain("4 archived");
  });

  it("renders Mirror Hub, Pause/Resume Sync, Unlink Confirm, and Collaborative Member Edit cards", () => {
    const hub = renderMirrorHubCard([
      { event: sampleEvent, mirror: sampleMirrorLive },
      { event: { ...sampleEvent, id: 102, tag: "#Dinner" }, mirror: sampleMirrorPaused },
      { event: { ...sampleEvent, id: 103, tag: "#Trip" }, mirror: null },
    ]);
    expect(hub).toContain("2/3 linked");
    expect(hub).toContain("Live · Collab");
    expect(hub).toContain("Paused");
    expect(hub).toContain("Not Linked");

    expect(renderMirrorActiveCard("#Goa2026", sampleMirrorLive)).toContain("Log &amp; Edit (Approval)");
    expect(renderMirrorActiveCard("#Goa2026", sampleMirrorPaused)).toContain("Sync Status: <b>Paused</b>");
    expect(renderMirrorUnlinkConfirmCard("#Goa2026", sampleMirrorLive)).toContain("Unlink Event Group?");
    expect(renderMirrorPauseNotice("#Goa2026", true)).toContain("Live Sync Paused");
    expect(renderMirrorPauseNotice("#Goa2026", false)).toContain("Live Sync Resumed");

    expect(mirrorActiveKeyboard(101, "COLLAB", true).inline_keyboard[1][0].text).toBe("Resume Sync");
    expect(mirrorActiveKeyboard(101, "COLLAB", false).inline_keyboard[1][0].text).toBe("Pause Sync");

    const collabSlipKb = tripSlipMirrorKeyboard({ txId: "TX-12345678", hasReceipt: false, canRequestEdit: true });
    expect(collabSlipKb.inline_keyboard.flat().map((b) => b.text)).toContain("Request Edit");
    const roSlipKb = tripSlipMirrorKeyboard({ txId: "TX-12345678", hasReceipt: false, canRequestEdit: false });
    expect(roSlipKb.inline_keyboard.flat().map((b) => b.text)).not.toContain("Request Edit");

    expect(renderTxEditMenuCard({ txId: "TX-1", amountPaise: 50000, description: "Cab", category: "Travel", eventTag: "#Goa2026", isMemberRequest: true })).toContain("Request Expense Edit");
    expect(renderTxEditPromptCard({ txId: "TX-1", field: "AMOUNT", currentValue: "₹500.00", isMemberRequest: true })).toContain("Reply to this message");
    expect(renderPendingEditApprovalCard({ txId: "TX-1", eventTag: "#Goa2026", submitterLabel: "@jo", fieldLabel: "Amount", oldValue: "₹500.00", newValue: "₹650.00", currentSummary: "Cab (₹500.00)" })).toContain("Pending Edit Request");
    expect(renderPendingEditAckCard({ txId: "TX-1", submitterLabel: "@jo", fieldLabel: "Note", newValue: "Airport cab" })).toContain("Waiting for Event Manager approval.");
  });
});

describe("Wayfare v4.0.0 — Universal #Audit Log Undo Attachment", () => {
  it("automatically attaches an Undo button to all undoable audit log actions and skips when undoAction is null", async () => {
    const sendMessage = vi.fn(async () => ({ ok: true, result: { message_id: 500 } }));
    const tg = { sendMessage } as unknown as TelegramClient;
    const db = {
      prepare: () => ({ bind: () => ({ run: async () => ({ success: true }) }) }),
    } as unknown as D1Database;
    const env = { DB: db } as unknown as Env;
    const ws: WorkspaceConfig = {
      id: 1,
      supergroup_id: "-100999",
      topic_dashboard: 10,
      topic_personal: 20,
      topic_receipts: 30,
      topic_audit_log: 40,
      topic_reminders: 50,
      dashboard_message_id: 101,
      dm_chat_id: "555",
      dm_dashboard_message_id: 202,
      bot_username: "wayfare_bot",
      reminder_cadence_hours: 72,
      iou_reminders_enabled: 1,
      reminders_settings_message_id: null,
    };

    const cases: { action: string; refType: Parameters<typeof logAuditEvent>[0]["refType"]; refId: string; expectedCb: string }[] = [
      { action: "TX_CREATE", refType: "TX", refId: "TX-11111111", expectedCb: `${CB.AUD_UNDO}TX:TX-11111111` },
      { action: "BAL_ADD", refType: "BAL", refId: "BAL-11111111", expectedCb: `${CB.AUD_UNDO}BAL:BAL-11111111` },
      { action: "IOU_ADD", refType: "IOU", refId: "IOU-11111111", expectedCb: `${CB.AUD_UNDO}IOU:IOU-11111111` },
      { action: "DEPOSIT", refType: "DEP", refId: "DEP-11111111", expectedCb: `${CB.AUD_UNDO}DEP:DEP-11111111` },
      { action: "KITTY_SWAP", refType: "SWP", refId: "SWP-11111111", expectedCb: `${CB.AUD_UNDO}SWP:SWP-11111111` },
      { action: "BUDGET_CHANGE", refType: "ADJ", refId: "ADJ-11111111", expectedCb: `${CB.AUD_UNDO}ADJ:ADJ-11111111` },
      { action: "SETTLE_PAID", refType: "SET", refId: "SET-11111111", expectedCb: `${CB.AUD_UNDO}SET:SET-11111111` },
      { action: "TRACKER_CREATE", refType: "TRACKER", refId: "7", expectedCb: `${CB.AUD_UNDO}TKC:7` },
      { action: "TRACKER_ARCHIVE", refType: "TRACKER", refId: "7", expectedCb: `${CB.AUD_UNDO}TKA:7` },
    ];

    for (const c of cases) {
      sendMessage.mockClear();
      await logAuditEvent({
        env,
        tg,
        ws,
        action: c.action,
        actorUserId: 1,
        actorLabel: "@owner",
        details: "Test entry",
        refType: c.refType,
        refId: c.refId,
      });
      expect(sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          chat_id: ws.supergroup_id,
          message_thread_id: ws.topic_audit_log,
          reply_markup: {
            inline_keyboard: [[{ text: "Undo", callback_data: c.expectedCb }]],
          },
        })
      );
    }

    // Explicitly passing undoAction: null suppresses the Undo button
    sendMessage.mockClear();
    await logAuditEvent({
      env,
      tg,
      ws,
      action: "TX_CREATE",
      actorUserId: 1,
      actorLabel: "@owner",
      details: "No undo",
      refType: "TX",
      refId: "TX-22222222",
      undoAction: null,
    });
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        reply_markup: undefined,
      })
    );
  });
});
