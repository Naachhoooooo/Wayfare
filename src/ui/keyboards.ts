// Wayfare v4.0 Inline Keyboard Builders
// Every button label is strictly emoji-free (clean typography + subtle arrows/symbols only).
// Every callback_data string is strictly <= 64 UTF-8 bytes (verified by Vitest suite).

import { CATEGORIES } from "../config/categories";
import { CB, IOU_PAGE_SIZE, SETTLEMENTS_PAGE_SIZE } from "../config/constants";
import { groupIousByPerson, iouRemainingPaise } from "../db/ious";
import { formatINR } from "../domain/money";
import {
  DraftScope,
  EventMirrorRecord,
  EventRecord,
  KittyMethod,
  LedgerEntryFilter,
  MirrorMode,
  ParticipantRecord,
  PaymentMethod,
  PaymentSource,
  PersonalIouRecord,
  PersonalTrackerRecord,
  ReminderCadenceHours,
  SettlementRecord,
  TrackerEntryRecord,
} from "../types/domain";
import { InlineKeyboardButton, InlineKeyboardMarkup } from "../types/telegram";
import { formatINRCompact, truncateLabel } from "./html";

const SHORT_PAIR_MAX_LEN = 18;

function isShortPair(a: string, b: string): boolean {
  return a.length <= SHORT_PAIR_MAX_LEN && b.length <= SHORT_PAIR_MAX_LEN;
}

function layoutTwoButtons(
  first: InlineKeyboardButton,
  second: InlineKeyboardButton,
  forceVertical = false
): InlineKeyboardButton[][] {
  if (!forceVertical && isShortPair(first.text, second.text)) {
    return [[first, second]];
  }
  return [[first], [second]];
}

function layoutPickerButtons(
  items: InlineKeyboardButton[],
  footerButton: InlineKeyboardButton
): InlineKeyboardButton[][] {
  const totalCount = items.length + 1;
  const stackAll =
    totalCount <= 4 || items.some((b) => b.text.length > SHORT_PAIR_MAX_LEN);

  const rows: InlineKeyboardButton[][] = [];
  if (stackAll) {
    for (const item of items) rows.push([item]);
  } else {
    for (let i = 0; i < items.length; i += 2) {
      rows.push(items.slice(i, i + 2));
    }
  }
  rows.push([footerButton]);
  return rows;
}

// ==========================================
// Home Hub, Live Dashboard & Balances Hub
// ==========================================

export function startActiveKeyboard(counts?: {
  activeEventsCount?: number;
  ledgersCount?: number;
  owedOpenCount?: number;
}): InlineKeyboardMarkup {
  const eventsLabel =
    counts?.activeEventsCount !== undefined
      ? `Events (${counts.activeEventsCount})`
      : "Events";
  const ledgersLabel =
    counts?.ledgersCount !== undefined && counts.ledgersCount > 0
      ? `Ledgers (${counts.ledgersCount})`
      : "Ledgers";
  const owedLabel =
    counts?.owedOpenCount !== undefined && counts.owedOpenCount > 0
      ? `Owed (${counts.owedOpenCount})`
      : "Owed";

  return {
    inline_keyboard: [
      [{ text: "+ Record Expense", callback_data: `${CB.REC_START}P` }],
      [
        { text: "Balances", callback_data: CB.BAL_HUB },
        { text: "Spend Log", callback_data: CB.DASH_MONTH },
      ],
      [
        { text: ledgersLabel, callback_data: CB.TRK_LIST },
        { text: eventsLabel, callback_data: CB.DASH_TRIPS },
      ],
      [
        { text: owedLabel, callback_data: CB.DASH_OWED },
        { text: "Mirrors", callback_data: CB.MIR_HUB },
      ],
      [
        { text: "Settings", callback_data: CB.CFG_VIEW },
        { text: "Help", callback_data: CB.OPEN_HELP },
      ],
    ],
  };
}

// Compact Monthly Dashboard keyboard (identical in DM & #Dashboard topic)
export function dashboardKeyboard(activeEventsCount: number, owedOpenCount = 0): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [
    [{ text: "+ Record Expense", callback_data: `${CB.REC_START}P` }],
    [
      { text: "Balances", callback_data: CB.BAL_HUB },
      { text: "Spend Log", callback_data: CB.DASH_MONTH },
    ],
    [
      { text: "Ledgers", callback_data: CB.TRK_LIST },
      { text: `Events (${activeEventsCount})`, callback_data: CB.DASH_TRIPS },
    ],
  ];
  if (owedOpenCount > 0) {
    rows.push([
      { text: `Owed (${owedOpenCount})`, callback_data: CB.DASH_OWED },
      { text: "Mirrors", callback_data: CB.MIR_HUB },
    ]);
    rows.push([
      { text: "Export CSV", callback_data: CB.DASH_CSV },
      { text: "Refresh", callback_data: CB.DASH_REF },
    ]);
  } else {
    rows.push([
      { text: "Mirrors", callback_data: CB.MIR_HUB },
      { text: "Export CSV", callback_data: CB.DASH_CSV },
    ]);
    rows.push([{ text: "Refresh", callback_data: CB.DASH_REF }]);
  }
  return { inline_keyboard: rows };
}

export function balancesHubKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Set Monthly Balance", callback_data: CB.BAL_SET_POCKET },
        { text: "+ Add Pocket Money", callback_data: CB.BAL_ADD_CREDIT },
      ],
      [
        { text: "Monthly Budget", callback_data: CB.BAL_SET_BUDGET },
        { text: "Category Budget", callback_data: CB.BAL_SET_CAT },
      ],
      [{ text: "← Home", callback_data: CB.NAV_HOME }],
    ],
  };
}

export function promptCancelKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Cancel", callback_data: `${CB.PROMPT_CANCEL}${token}` }]],
  };
}

// Interactive Active Events picker (opens Event Pool in place)
export function activeEventsKeyboard(events: EventRecord[]): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = events.slice(0, 10).map((e) => [
    {
      text: e.target_budget_paise > 0 ? `${e.tag} · ${formatINR(e.target_budget_paise)}` : e.tag,
      callback_data: `${CB.NAV_POOL}${e.id}`,
    },
  ]);
  rows.push([
    { text: "Mirrors", callback_data: CB.MIR_HUB },
    { text: "← Home", callback_data: CB.NAV_HOME },
  ]);
  return { inline_keyboard: rows };
}

// Compact period switcher
export function periodSummaryKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Today", callback_data: CB.VIEW_TODAY },
        { text: "Last 7 Days", callback_data: CB.VIEW_WEEK },
      ],
      [
        { text: "This Month", callback_data: CB.VIEW_MONTH },
        { text: "Export CSV", callback_data: CB.DASH_CSV },
      ],
      [{ text: "← Home", callback_data: CB.NAV_HOME }],
    ],
  };
}

// Two-Tier /help Quick-Start -> 1-step expand
export function helpQuickKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Full Command Guide →", callback_data: CB.OPEN_HELP_FULL }],
      [{ text: "← Home", callback_data: CB.NAV_HOME }],
    ],
  };
}

// Two-Tier /help Full Command Guide -> 1-step back
export function helpFullKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "← Quick Start", callback_data: CB.OPEN_HELP },
        { text: "← Home", callback_data: CB.NAV_HOME },
      ],
    ],
  };
}

// ==========================================
// Settings & Reminders
// ==========================================

export function configReadyKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: layoutTwoButtons(
      { text: "Settings", callback_data: CB.CFG_VIEW },
      { text: "Command Guide", callback_data: CB.OPEN_HELP }
    ),
  };
}

export function configPanelKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Verify Topics", callback_data: CB.CFG_VERIFY },
        { text: "Re-pin Dashboards", callback_data: CB.CFG_REPIN },
      ],
      [
        { text: "Reminders", callback_data: CB.CFG_REMINDERS },
        { text: "Relink Chat", callback_data: CB.CFG_RELINK },
      ],
      [{ text: "← Home", callback_data: CB.NAV_HOME }],
    ],
  };
}

export function remindersSettingsKeyboard(params: {
  cadenceHours: ReminderCadenceHours;
  splitNudgesOn: boolean;
  iouRemindersOn: boolean;
  includeBackToConfig?: boolean;
}): InlineKeyboardMarkup {
  const { cadenceHours, splitNudgesOn, iouRemindersOn, includeBackToConfig } = params;
  const mark = (hours: ReminderCadenceHours, label: string) =>
    cadenceHours === hours ? `• ${label}` : label;

  const rows: InlineKeyboardButton[][] = [
    [
      { text: mark(0, "Off"), callback_data: `${CB.REM_CADENCE}0` },
      { text: mark(24, "Daily"), callback_data: `${CB.REM_CADENCE}24` },
      { text: mark(72, "3 Days"), callback_data: `${CB.REM_CADENCE}72` },
      { text: mark(168, "Weekly"), callback_data: `${CB.REM_CADENCE}168` },
    ],
    [
      { text: `IOUs: ${iouRemindersOn ? "ON" : "OFF"} ↻`, callback_data: CB.REM_TOGGLE_IOU },
      { text: `Splits: ${splitNudgesOn ? "ON" : "OFF"} ↻`, callback_data: CB.REM_TOGGLE_SPLIT },
    ],
    [
      { text: "+ Manual Reminder", callback_data: CB.REM_NEW_MANUAL },
      { text: "Check Due Now", callback_data: CB.REM_RUN_NOW },
    ],
    [
      { text: "Pin in #Reminders", callback_data: CB.REM_PIN_SETTINGS },
      includeBackToConfig
        ? { text: "← Settings", callback_data: CB.CFG_VIEW }
        : { text: "← Home", callback_data: CB.NAV_HOME },
    ],
  ];

  return { inline_keyboard: rows };
}

export function configRelinkKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "← Back to Settings", callback_data: CB.CFG_VIEW }]],
  };
}

export function configFailedKeyboard(targetChatId: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Re-check Setup", callback_data: `${CB.CFG_RECHECK}${targetChatId}` }]],
  };
}

// ==========================================
// Slips, Edits & Draft Wizard
// ==========================================

export function balanceAddedKeyboard(creditId: string, method: PaymentMethod): InlineKeyboardMarkup {
  return {
    inline_keyboard: layoutTwoButtons(
      { text: `Method: ${method} ↻`, callback_data: `${CB.BAL_METHOD}${creditId}` },
      { text: "Undo", callback_data: `${CB.BAL_UNDO}${creditId}` }
    ),
  };
}

export function budgetUndoKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Undo", callback_data: `${CB.BUDGET_UNDO}${token}` }]],
  };
}

// Compact Personal Expense Slip -> Category / Method + Ledger routing / Already-Paid + Undo
export function personalSlipKeyboard(
  txId: string,
  method: PaymentMethod,
  receiptUrl?: string | null,
  trackerTag?: string | null,
  alreadyPaid = false
): InlineKeyboardMarkup {
  const ledgerBtn: InlineKeyboardButton = {
    text: trackerTag ? `Ledger: ${truncateLabel(trackerTag, 11)}` : "Ledger",
    callback_data: `${CB.TX_TRK_OPEN}${txId}`,
  };
  const paidBtn: InlineKeyboardButton = {
    text: alreadyPaid ? "Already Paid: ON ↻" : "Already Paid: OFF ↻",
    callback_data: `${CB.TX_PAID_TOGGLE}${txId}`,
  };
  const rows: InlineKeyboardButton[][] = [
    [
      { text: "Category", callback_data: `${CB.TX_CAT_OPEN}${txId}` },
      { text: `Method: ${method} ↻`, callback_data: `${CB.TX_METHOD}${txId}` },
    ],
    [ledgerBtn, paidBtn],
  ];
  if (receiptUrl) {
    rows.push([
      { text: "View Receipt →", url: receiptUrl },
      { text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` },
    ]);
  } else {
    rows.push([{ text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` }]);
  }
  return { inline_keyboard: rows };
}

// Saved Personal Slip -> In-place Ledger Routing Picker
export function txLedgerPickerKeyboard(
  txId: string,
  trackers: (Pick<PersonalTrackerRecord, "id" | "tag"> & { name?: string })[],
  currentTrackerId?: number | null
): InlineKeyboardMarkup {
  const btns: InlineKeyboardButton[] = trackers.slice(0, 12).map((t) => {
    const label = t.name?.trim() || t.tag.replace(/^#+/, "") || "Ledger";
    return {
      text: currentTrackerId === t.id ? `• ${truncateLabel(label, 14)}` : truncateLabel(label, 15),
      callback_data: `${CB.TX_TRK_SET}${txId}:${t.id}`,
    };
  });
  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < btns.length; i += 2) {
    rows.push(btns.slice(i, i + 2));
  }
  if (currentTrackerId) {
    rows.push([{ text: "Personal Only (Unlink)", callback_data: `${CB.TX_TRK_SET}${txId}:0` }]);
  }
  rows.push([{ text: "← Back", callback_data: `${CB.TX_TRK_BACK}${txId}` }]);
  return { inline_keyboard: rows };
}

// Compact Event Expense Slip (Owner Vault)
export function tripSlipOwnerKeyboard(params: {
  txId: string;
  payerLabel: string;
  paymentSource: PaymentSource;
  paymentMethod: PaymentMethod;
  receiptUrl?: string | null;
  pendingApproval?: boolean;
}): InlineKeyboardMarkup {
  const { txId, payerLabel, paymentSource, paymentMethod, receiptUrl, pendingApproval } = params;
  const sourceLabel =
    paymentSource === "KITTY" ? `Pool (${paymentMethod})` : "Pocket";
  const hasPayerToggle = paymentSource === "PERSONAL";

  const rows: InlineKeyboardButton[][] = [];
  if (hasPayerToggle) {
    rows.push([
      { text: `Payer: ${payerLabel} ↻`, callback_data: `${CB.TX_PAYER_CYC}${txId}` },
      { text: `Source: ${sourceLabel} ↻`, callback_data: `${CB.TX_SOURCE}${txId}` },
    ]);
    rows.push([
      { text: "Category", callback_data: `${CB.TX_CAT_OPEN}${txId}` },
      { text: "Split Details", callback_data: `${CB.TX_SPLIT}${txId}` },
    ]);
  } else {
    rows.push([
      { text: `Source: ${sourceLabel} ↻`, callback_data: `${CB.TX_SOURCE}${txId}` },
      { text: "Category", callback_data: `${CB.TX_CAT_OPEN}${txId}` },
    ]);
    rows.push([
      { text: "Split Details", callback_data: `${CB.TX_SPLIT}${txId}` },
      { text: "Edit", callback_data: `${CB.TX_EDIT_OPEN}${txId}` },
    ]);
  }

  if (pendingApproval) {
    rows.push([{ text: "Confirm & Publish", callback_data: `${CB.TX_APPROVE}${txId}` }]);
    rows.push([{ text: "Reject", callback_data: `${CB.TX_REJECT}${txId}` }]);
  } else if (hasPayerToggle) {
    rows.push([
      { text: "Edit", callback_data: `${CB.TX_EDIT_OPEN}${txId}` },
      { text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` },
    ]);
    if (receiptUrl) {
      rows.push([{ text: "View Receipt →", url: receiptUrl }]);
    }
  } else {
    if (receiptUrl) {
      rows.push([
        { text: "View Receipt →", url: receiptUrl },
        { text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` },
      ]);
    } else {
      rows.push([{ text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` }]);
    }
  }

  return { inline_keyboard: rows };
}

// Unified Event Group Slip keyboard (Owner edits directly; Collab members can Request Edit -> Owner approval)
export function tripSlipMirrorKeyboard(params: {
  txId: string;
  hasReceipt: boolean;
  mirrorReceiptUrl?: string | null;
  paymentSource?: PaymentSource;
  paymentMethod?: PaymentMethod;
  pendingApproval?: boolean;
  canRequestEdit?: boolean;
}): InlineKeyboardMarkup {
  const splitBtn: InlineKeyboardButton = {
    text: "Split Details",
    callback_data: `${CB.TX_SPLIT}${params.txId}`,
  };
  const undoBtn: InlineKeyboardButton = {
    text: "Undo",
    callback_data: `${CB.TX_UNDO}${params.txId}`,
  };

  if (params.pendingApproval) {
    return {
      inline_keyboard: [[splitBtn, undoBtn]],
    };
  }

  const rows: InlineKeyboardButton[][] = [];
  if (params.paymentSource && params.paymentMethod) {
    const sourceLabel =
      params.paymentSource === "KITTY" ? `Pool (${params.paymentMethod})` : "Pocket";
    rows.push([
      { text: "Category", callback_data: `${CB.TX_CAT_OPEN}${params.txId}` },
      { text: `Source: ${sourceLabel} ↻`, callback_data: `${CB.TX_SOURCE}${params.txId}` },
    ]);
  }

  if (params.canRequestEdit) {
    rows.push([
      { text: "Request Edit", callback_data: `${CB.TX_EDIT_OPEN}${params.txId}` },
      splitBtn,
    ]);
    if (params.hasReceipt) {
      const receiptBtn: InlineKeyboardButton = params.mirrorReceiptUrl
        ? { text: "View Receipt →", url: params.mirrorReceiptUrl }
        : { text: "View Receipt", callback_data: `${CB.RCPT_SHOW}${params.txId}` };
      rows.push([receiptBtn, undoBtn]);
    } else {
      rows.push([undoBtn]);
    }
  } else {
    rows.push([splitBtn, undoBtn]);
    if (params.hasReceipt) {
      const receiptBtn: InlineKeyboardButton = params.mirrorReceiptUrl
        ? { text: "View Receipt →", url: params.mirrorReceiptUrl }
        : { text: "View Receipt", callback_data: `${CB.RCPT_SHOW}${params.txId}` };
      rows.push([receiptBtn]);
    }
  }
  return { inline_keyboard: rows };
}

// Event Expense Edit & Member Edit Request Keyboards
export function txEditFieldKeyboard(txId: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Amount", callback_data: `${CB.TX_EDIT_FIELD}${txId}:A` },
        { text: "Note", callback_data: `${CB.TX_EDIT_FIELD}${txId}:N` },
        { text: "Category", callback_data: `${CB.TX_EDIT_FIELD}${txId}:C` },
      ],
      [{ text: "← Back", callback_data: `${CB.TX_CAT_BACK}${txId}` }],
    ],
  };
}

export function txEditCategoryKeyboard(txId: string): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < CATEGORIES.length; i += 3) {
    rows.push(
      CATEGORIES.slice(i, i + 3).map((cat) => ({
        text: cat,
        callback_data: `${CB.TX_EDIT_CAT}${txId}:${cat}`,
      }))
    );
  }
  rows.push([{ text: "← Back", callback_data: `${CB.TX_EDIT_OPEN}${txId}` }]);
  return { inline_keyboard: rows };
}

export function txEditApprovalKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Approve Edit", callback_data: `${CB.TX_EDIT_APPROVE}${token}` }],
      [{ text: "Decline", callback_data: `${CB.TX_EDIT_REJECT}${token}` }],
    ],
  };
}

export function txEditPendingAckKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Cancel Request", callback_data: `${CB.TX_EDIT_CANCEL}${token}` }]],
  };
}

// Interactive 3-Step Transaction Wizard Keyboards
export function txDraftAmountKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Cancel", callback_data: `${CB.DFT_CANCEL}${token}` }]],
  };
}

export function txDraftPurposeKeyboard(token: string): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < CATEGORIES.length; i += 3) {
    rows.push(
      CATEGORIES.slice(i, i + 3).map((cat) => ({
        text: cat,
        callback_data: `${CB.DFT_CAT}${token}:${cat}`,
      }))
    );
  }
  rows.push([
    { text: "← Back", callback_data: `${CB.DFT_BACK}${token}` },
    { text: "Cancel", callback_data: `${CB.DFT_CANCEL}${token}` },
  ]);
  return { inline_keyboard: rows };
}

export function txDraftMethodKeyboard(
  token: string,
  scope: DraftScope,
  options?: {
    currentLedgerTag?: string | null;
    showLedgerButton?: boolean;
    alreadyPaid?: boolean;
  }
): InlineKeyboardMarkup {
  const navRow: InlineKeyboardButton[] = [
    { text: "← Back", callback_data: `${CB.DFT_BACK}${token}` },
    { text: "Cancel", callback_data: `${CB.DFT_CANCEL}${token}` },
  ];

  if (scope === "EVENT") {
    return {
      inline_keyboard: [
        [
          { text: "Pocket · UPI", callback_data: `${CB.DFT_SAVE}${token}:PU` },
          { text: "Pocket · Cash", callback_data: `${CB.DFT_SAVE}${token}:PC` },
        ],
        [
          { text: "Pool · UPI", callback_data: `${CB.DFT_SAVE}${token}:KU` },
          { text: "Pool · Cash", callback_data: `${CB.DFT_SAVE}${token}:KC` },
        ],
        [{ text: "Skip · Save Default", callback_data: `${CB.DFT_SAVE}${token}:PU` }],
        navRow,
      ],
    };
  }

  const rows: InlineKeyboardButton[][] = [
    [
      { text: "UPI", callback_data: `${CB.DFT_SAVE}${token}:PU` },
      { text: "Cash", callback_data: `${CB.DFT_SAVE}${token}:PC` },
      { text: "Card", callback_data: `${CB.DFT_SAVE}${token}:PD` },
    ],
    [{ text: "Skip · Save as UPI", callback_data: `${CB.DFT_SAVE}${token}:PU` }],
    [
      {
        text: options?.alreadyPaid
          ? "Balance: Already Paid (Skip Deduct) ↻"
          : "Balance: Deduct Now ↻",
        callback_data: `${CB.DFT_PAID_TOGGLE}${token}`,
      },
    ],
  ];

  if (options?.showLedgerButton) {
    const destLabel = options.currentLedgerTag
      ? `Ledger: ${truncateLabel(options.currentLedgerTag, 14)} ▾`
      : "Ledger: Personal ▾";
    rows.push([{ text: destLabel, callback_data: `${CB.DFT_TRK_OPEN}${token}` }]);
  }

  rows.push(navRow);
  return { inline_keyboard: rows };
}

// Guided Step-3 -> In-place Ledger Destination Picker
export function txDraftLedgerPickerKeyboard(
  token: string,
  trackers: (Pick<PersonalTrackerRecord, "id" | "tag"> & { name?: string })[],
  currentTrackerId?: number | null
): InlineKeyboardMarkup {
  const btns: InlineKeyboardButton[] = trackers.slice(0, 12).map((t) => {
    const label = t.name?.trim() || t.tag.replace(/^#+/, "") || "Ledger";
    return {
      text: currentTrackerId === t.id ? `• ${truncateLabel(label, 14)}` : truncateLabel(label, 15),
      callback_data: `${CB.DFT_TRK_SET}${token}:${t.id}`,
    };
  });
  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < btns.length; i += 2) {
    rows.push(btns.slice(i, i + 2));
  }
  rows.push([
    {
      text: !currentTrackerId ? "• Personal (No Ledger)" : "Personal (No Ledger)",
      callback_data: `${CB.DFT_TRK_SET}${token}:0`,
    },
  ]);
  rows.push([{ text: "← Back", callback_data: `${CB.DFT_TRK_BACK}${token}` }]);
  return { inline_keyboard: rows };
}

// 9 short categories (3x3 grid) + full-width Back
export function categoryPickerKeyboard(txId: string): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < CATEGORIES.length; i += 3) {
    rows.push(
      CATEGORIES.slice(i, i + 3).map((cat) => ({
        text: cat,
        callback_data: `${CB.TX_CAT_SET}${txId}:${cat}`,
      }))
    );
  }
  rows.push([{ text: "← Back", callback_data: `${CB.TX_CAT_BACK}${txId}` }]);
  return { inline_keyboard: rows };
}

export function payerPickerKeyboard(txId: string, participants: ParticipantRecord[]): InlineKeyboardMarkup {
  const items: InlineKeyboardButton[] = participants.map((p) => ({
    text: p.display_name,
    callback_data: `${CB.TX_PAYER_SET}${txId}:${p.id}`,
  }));
  return {
    inline_keyboard: layoutPickerButtons(items, {
      text: "← Back",
      callback_data: `${CB.TX_CAT_BACK}${txId}`,
    }),
  };
}

// ==========================================
// Members, Deposits, Swaps, Adjustments & Audit Log
// ==========================================

export function membersPanelKeyboard(
  eventId: number,
  includeBackToPool = false
): InlineKeyboardMarkup {
  const refreshBtn: InlineKeyboardButton = {
    text: "Refresh",
    callback_data: includeBackToPool ? `${CB.MEM_REF}${eventId}:back` : `${CB.MEM_REF}${eventId}`,
  };
  if (includeBackToPool) {
    return {
      inline_keyboard: layoutTwoButtons(
        { text: "← Event Pool", callback_data: `${CB.NAV_POOL}${eventId}` },
        refreshBtn
      ),
    };
  }
  return { inline_keyboard: [[refreshBtn]] };
}

export function retroSplitKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Include in Previous Expenses", callback_data: `${CB.MEM_RETRO_YES}${token}` }],
      [{ text: "New Expenses Only", callback_data: `${CB.MEM_RETRO_NO}${token}` }],
    ],
  };
}

export function depositOwnerKeyboard(depId: string, method: KittyMethod): InlineKeyboardMarkup {
  return {
    inline_keyboard: layoutTwoButtons(
      { text: `Method: ${method} ↻`, callback_data: `${CB.DEP_METHOD}${depId}` },
      { text: "Undo", callback_data: `${CB.DEP_UNDO}${depId}` }
    ),
  };
}

export function swapOwnerKeyboard(swapId: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Undo", callback_data: `${CB.SWP_UNDO}${swapId}` }]],
  };
}

export function adjustmentOwnerKeyboard(adjId: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Undo", callback_data: `${CB.ADJ_UNDO}${adjId}` }]],
  };
}

export type AuditUndoCode =
  | "TX"
  | "BAL"
  | "IOU"
  | "IR"
  | "DEP"
  | "SWP"
  | "ADJ"
  | "SET"
  | "TKC"
  | "TKA"
  | "ACT";

export function auditUndoKeyboard(
  code: AuditUndoCode,
  refIdOrToken: string
): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Undo", callback_data: `${CB.AUD_UNDO}${code}:${refIdOrToken}` }],
    ],
  };
}

export function auditRestoreKeyboard(
  refType: "TX" | "DEP" | "SWP" | "ADJ" | "IOU" | "BAL",
  refId: string
): InlineKeyboardMarkup {
  const prefix =
    refType === "TX"
      ? CB.TX_RESTORE
      : refType === "DEP"
        ? CB.DEP_RESTORE
        : refType === "SWP"
          ? CB.SWP_RESTORE
          : refType === "IOU"
            ? CB.IOU_RESTORE
            : refType === "BAL"
              ? CB.BAL_RESTORE
              : CB.ADJ_RESTORE;
  return {
    inline_keyboard: [[{ text: "Restore", callback_data: `${prefix}${refId}` }]],
  };
}

export function expenseShortfallKeyboard(params: {
  token: string;
  shortfallPaise: number;
  custodianId: number;
  custodianName: string;
}): InlineKeyboardMarkup {
  const amt = formatINR(params.shortfallPaise);
  return {
    inline_keyboard: [
      [{ text: `Split ${amt}: Paid by ${params.custodianName}`, callback_data: `${CB.SF_SPLIT}${params.token}:${params.custodianId}` }],
      [{ text: `Split ${amt}: Another Member`, callback_data: `${CB.SF_PICK}${params.token}` }],
      [{ text: `Keep -${amt} (Unlogged Deposit)`, callback_data: `${CB.SF_KEEP}${params.token}` }],
    ],
  };
}

export function swapShortfallKeyboard(token: string, deficitPaise: number, method: KittyMethod): InlineKeyboardMarkup {
  return {
    inline_keyboard: layoutTwoButtons(
      { text: `Log ${formatINR(deficitPaise)} ${method} Deposit`, callback_data: `${CB.SF_DEP_PICK}${token}` },
      { text: "Keep Temporary Deficit", callback_data: `${CB.SF_KEEP}${token}` },
      true
    ),
  };
}

export function shortfallMemberPickerKeyboard(
  token: string,
  participants: ParticipantRecord[],
  forDeposit: boolean
): InlineKeyboardMarkup {
  const prefix = forDeposit ? CB.SF_DEP_EXEC : CB.SF_SPLIT;
  const items: InlineKeyboardButton[] = participants.map((p) => ({
    text: p.display_name,
    callback_data: `${prefix}${token}:${p.id}`,
  }));
  return {
    inline_keyboard: layoutPickerButtons(items, {
      text: "Cancel",
      callback_data: `${CB.SF_KEEP}${token}`,
    }),
  };
}

export function confirmKeyboard(token: string, confirmLabel = "Confirm"): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: confirmLabel, callback_data: `${CB.CONFIRM}${token}` }],
      [{ text: "Cancel", callback_data: `${CB.CANCEL}${token}` }],
    ],
  };
}

export function undoWipeKeyboard(eventId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Restore Event", callback_data: `${CB.UNDO_WIPE}${eventId}` }]],
  };
}

// ==========================================
// Event Pool, Settlements & Reports
// ==========================================

export function poolStatusKeyboard(eventId: number, isOwnerContext = true): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [
    [{ text: "+ Record Expense", callback_data: `${CB.REC_START}E:${eventId}` }],
  ];
  if (isOwnerContext) {
    rows.push(
      [
        { text: "Settlements", callback_data: `${CB.NAV_SETTLE}${eventId}` },
        { text: "Members", callback_data: `${CB.NAV_MEMBERS}${eventId}` },
      ],
      [
        { text: "Mirror", callback_data: `${CB.MIR_VIEW}${eventId}` },
        { text: "Summary", callback_data: `${CB.TRIP_REPORT}${eventId}` },
      ],
      [{ text: "Refresh", callback_data: `${CB.REF_POOL}${eventId}` }]
    );
  } else {
    rows.push(
      [
        { text: "Settlements", callback_data: `${CB.NAV_SETTLE}${eventId}` },
        { text: "Summary", callback_data: `${CB.TRIP_REPORT}${eventId}` },
      ],
      [{ text: "Refresh", callback_data: `${CB.REF_POOL}${eventId}` }]
    );
  }
  return { inline_keyboard: rows };
}

export function settlementOverviewKeyboard(
  eventId: number,
  hasTransfers: boolean,
  isOwnerContext = true
): InlineKeyboardMarkup {
  const reportBtn: InlineKeyboardButton = {
    text: "Summary",
    callback_data: `${CB.TRIP_REPORT}${eventId}`,
  };
  const refreshBtn: InlineKeyboardButton = {
    text: "Refresh",
    callback_data: `${CB.REF_SETTLE}${eventId}`,
  };

  if (hasTransfers && isOwnerContext) {
    return {
      inline_keyboard: [
        [{ text: "Manage Settlements", callback_data: `${CB.SET_LIST}${eventId}:1` }],
        [reportBtn, refreshBtn],
      ],
    };
  }

  return { inline_keyboard: [[reportBtn, refreshBtn]] };
}

export function settlementsPickerKeyboard(params: {
  eventId: number;
  transfers: SettlementRecord[];
  page: number;
  pageSize?: number;
}): { markup: InlineKeyboardMarkup; page: number; totalPages: number } {
  const pageSize = Math.max(1, params.pageSize ?? SETTLEMENTS_PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(params.transfers.length / pageSize));
  const safePage = Math.min(Math.max(1, Math.trunc(params.page || 1)), totalPages);
  const start = (safePage - 1) * pageSize;
  const slice = params.transfers.slice(start, start + pageSize);

  const rows: InlineKeyboardButton[][] = slice.map((t) => [
    {
      text: `${t.from_label} → ${t.to_label} · ${formatINR(t.amount_paise)}${t.is_muted ? " (Muted)" : ""}`,
      callback_data: `${CB.SET_VIEW}${t.id}:${safePage}`,
    },
  ]);

  if (totalPages > 1) {
    const pagerRow: InlineKeyboardButton[] = [];
    if (safePage > 1) {
      pagerRow.push({
        text: "← Prev",
        callback_data: `${CB.SET_LIST}${params.eventId}:${safePage - 1}`,
      });
    }
    pagerRow.push({
      text: `Page ${safePage} / ${totalPages}`,
      callback_data: CB.SET_PAGE_NOOP,
    });
    if (safePage < totalPages) {
      pagerRow.push({
        text: "Next →",
        callback_data: `${CB.SET_LIST}${params.eventId}:${safePage + 1}`,
      });
    }
    rows.push(pagerRow);
  }

  rows.push([{ text: "← Summary", callback_data: `${CB.NAV_SETTLE}${params.eventId}` }]);

  return {
    markup: { inline_keyboard: rows },
    page: safePage,
    totalPages,
  };
}

export function individualSettlementKeyboard(params: {
  settlementId: string;
  eventId: number;
  amountPaise: number;
  isMuted: boolean;
  page?: number;
}): InlineKeyboardMarkup {
  const page = Math.max(1, params.page ?? 1);
  return {
    inline_keyboard: [
      [{ text: `Mark Paid · ${formatINR(params.amountPaise)}`, callback_data: `${CB.PAY}${params.settlementId}:${page}` }],
      [{ text: params.isMuted ? "Unmute" : "Mute", callback_data: `${CB.SET_MUTE}${params.settlementId}:${page}` }],
      [{ text: "← Settlements", callback_data: `${CB.SET_LIST}${params.eventId}:${page}` }],
    ],
  };
}

export function splitDetailClearedKeyboard(params: {
  settlementId: string;
  eventId: number;
  includeBack: boolean;
  isOwnerContext: boolean;
  page?: number;
}): InlineKeyboardMarkup {
  const page = Math.max(1, params.page ?? 1);
  const undoBtn: InlineKeyboardButton = {
    text: "Undo",
    callback_data: `${CB.UNDO_SET}${params.settlementId}:${page}`,
  };
  const backBtn: InlineKeyboardButton = {
    text: "← Settlements",
    callback_data: `${CB.SET_LIST}${params.eventId}:${page}`,
  };
  if (params.isOwnerContext && params.includeBack) {
    return { inline_keyboard: layoutTwoButtons(undoBtn, backBtn) };
  }
  const rows: InlineKeyboardButton[][] = [];
  if (params.isOwnerContext) rows.push([undoBtn]);
  if (params.includeBack) rows.push([backBtn]);
  return { inline_keyboard: rows };
}

export function tripReportKeyboard(eventId: number, includeCsv: boolean): InlineKeyboardMarkup {
  if (!includeCsv) return { inline_keyboard: [] };
  return {
    inline_keyboard: [[{ text: "Export Event CSV", callback_data: `${CB.TRIP_CSV}${eventId}` }]],
  };
}

// ==========================================
// Mirror Manager (/mirror)
// ==========================================

export function mirrorHubKeyboard(
  items: { event: EventRecord; mirror: EventMirrorRecord | null }[]
): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = items.slice(0, 10).map(({ event, mirror }) => {
    let status = "Not Linked";
    if (mirror) {
      if (mirror.is_paused === 1) status = "Paused";
      else status = mirror.mode === "COLLAB" ? "Live · Collab" : "Live · Manager";
    }
    return [
      {
        text: `${truncateLabel(event.tag, 15)} · ${status}`,
        callback_data: `${CB.MIR_VIEW}${event.id}`,
      },
    ];
  });
  rows.push([
    { text: "Refresh", callback_data: CB.MIR_HUB },
    { text: "← Home", callback_data: CB.NAV_HOME },
  ]);
  return { inline_keyboard: rows };
}

export function mirrorPairingKeyboard(params: {
  token: string;
  mode: MirrorMode;
  botUsername: string | null;
  includeBackToHub?: boolean;
}): InlineKeyboardMarkup {
  const modeLabel = params.mode === "COLLAB" ? "Collaborative" : "Manager Only";
  const shortCode = params.token.replace(/^MIR-/i, "");
  const rows: InlineKeyboardButton[][] = [
    [{ text: `Sync Mode: ${modeLabel} ↻`, callback_data: `${CB.MIR_PMODE}${params.token}` }],
  ];
  if (params.botUsername) {
    rows.push([
      {
        text: "Link Event Group →",
        url: `https://t.me/${params.botUsername}?startgroup=m_${shortCode}`,
      },
    ]);
  }
  if (params.includeBackToHub) {
    rows.push([
      { text: "← Mirrors", callback_data: CB.MIR_HUB },
      { text: "Cancel", callback_data: `${CB.CANCEL}${params.token}` },
    ]);
  } else {
    rows.push([{ text: "Cancel", callback_data: `${CB.CANCEL}${params.token}` }]);
  }
  return { inline_keyboard: rows };
}

export function mirrorActiveKeyboard(
  eventId: number,
  mode: MirrorMode,
  isPaused = false,
  includeBackToHub = true
): InlineKeyboardMarkup {
  const modeLabel = mode === "COLLAB" ? "Collaborative" : "Manager Only";
  const rows: InlineKeyboardButton[][] = [
    [{ text: `Sync Mode: ${modeLabel} ↻`, callback_data: `${CB.MIR_MODE}${eventId}` }],
    [
      { text: isPaused ? "Resume Sync" : "Pause Sync", callback_data: `${CB.MIR_PAUSE}${eventId}` },
      { text: "Post Summary", callback_data: `${CB.MIR_POST}${eventId}` },
    ],
    [
      { text: "Test Link", callback_data: `${CB.MIR_TEST}${eventId}` },
      { text: "Unlink Group", callback_data: `${CB.MIR_UNLINK_CONFIRM}${eventId}` },
    ],
  ];
  if (includeBackToHub) {
    rows.push([{ text: "← Mirrors", callback_data: CB.MIR_HUB }]);
  }
  return { inline_keyboard: rows };
}

export function mirrorUnlinkConfirmKeyboard(eventId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Confirm Unlink & Leave", callback_data: `${CB.MIR_UNLINK}${eventId}` }],
      [{ text: "Cancel", callback_data: `${CB.MIR_VIEW}${eventId}` }],
    ],
  };
}

// ==========================================
// Receipts, Topics & Reminders
// ==========================================

export function receiptVerifyKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Approve & Archive", callback_data: `${CB.RCPT_APPROVE}${token}` }],
      [{ text: "Reject", callback_data: `${CB.RCPT_REJECT}${token}` }],
    ],
  };
}

export function receiptPopupCloseKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Close", callback_data: CB.RCPT_CLOSE }]],
  };
}

export function receiptJumpKeyboard(url: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Jump to Slip →", url }]],
  };
}

export function topicOnboardingKeyboard(threadId: number, eventId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Set ₹10k Budget", callback_data: `${CB.EVT_CAP}${threadId}:1000000` },
        { text: "Pool Info", callback_data: `${CB.NAV_POOL}${eventId}` },
      ],
      [{ text: "Switch to Long-Term Ledger", callback_data: `${CB.EVT_AS_TRACKER}${threadId}` }],
      [{ text: "Disconnect Topic", callback_data: `${CB.EVT_UNTRACK}${threadId}` }],
    ],
  };
}

export function topicClosedKeyboard(eventId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Settlement Summary", callback_data: `${CB.NAV_SETTLE}${eventId}` }],
      [{ text: "Overview Summary", callback_data: `${CB.TRIP_REPORT}${eventId}` }],
    ],
  };
}

export function splitReminderKeyboard(
  settlementId: string,
  amountPaise: number,
  isMuted = false
): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: `Mark Paid · ${formatINR(amountPaise)}`, callback_data: `${CB.PAY}${settlementId}` }],
      [{ text: isMuted ? "Unmute" : "Mute", callback_data: `${CB.SET_MUTE}${settlementId}` }],
    ],
  };
}

export function iouReminderKeyboard(params: {
  reminderId: number;
  iouId: string;
  remainingPaise: number;
}): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        {
          text: `Mark Repaid · ${formatINR(params.remainingPaise)}`,
          callback_data: `${CB.REM_IOU_PAID}${params.reminderId}:${params.iouId}`,
        },
      ],
      [
        { text: "Snooze 3d", callback_data: `${CB.REM_SNOOZE}I:${params.iouId}` },
        { text: "Resolve", callback_data: `${CB.REM_CLEAR}${params.reminderId}` },
      ],
    ],
  };
}

export function manualReminderKeyboard(reminderId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Snooze 3d", callback_data: `${CB.REM_SNOOZE}${reminderId}` },
        { text: "Mark Resolved", callback_data: `${CB.REM_CLEAR}${reminderId}` },
      ],
    ],
  };
}

export function optInRestoreKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Open Reminder Settings", callback_data: CB.CFG_REMINDERS }]],
  };
}

// ==========================================
// Personal IOUs ("Owed to You")
// ==========================================

export function iouRecordedKeyboard(iou: PersonalIouRecord): InlineKeyboardMarkup {
  const rem = iouRemainingPaise(iou);
  return {
    inline_keyboard: [
      [{ text: `Mark Repaid · ${formatINR(rem)}`, callback_data: `${CB.IOU_PAID}${iou.id}` }],
      [
        { text: `Method: ${iou.payment_method} ↻`, callback_data: `${CB.IOU_METHOD}${iou.id}` },
        { text: "Undo", callback_data: `${CB.IOU_UNDO}${iou.id}` },
      ],
    ],
  };
}

export function owedPickerKeyboard(params: {
  ious: PersonalIouRecord[];
  page: number;
}): { markup: InlineKeyboardMarkup; page: number; totalPages: number } {
  const grouped = groupIousByPerson(params.ious);
  const pageSize = IOU_PAGE_SIZE * 2;
  const totalPages = Math.max(1, Math.ceil(grouped.length / pageSize));
  const safePage = Math.min(Math.max(1, params.page), totalPages);
  const start = (safePage - 1) * pageSize;
  const slice = grouped.slice(start, start + pageSize);

  const personButtons: InlineKeyboardButton[] = slice.map((g) => {
    const shortKey = g.personKey.slice(0, 32);
    return {
      text: `${truncateLabel(g.personLabel, 12)} · ${formatINRCompact(g.remainingPaise)}`,
      callback_data: `${CB.IOU_PERSON}${shortKey}:${safePage}`,
    };
  });

  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < personButtons.length; i += 2) {
    rows.push(personButtons.slice(i, i + 2));
  }

  if (totalPages > 1) {
    const pager: InlineKeyboardButton[] = [];
    if (safePage > 1) {
      pager.push({ text: "← Prev", callback_data: `${CB.IOU_LIST}${safePage - 1}` });
    }
    pager.push({ text: `Page ${safePage} / ${totalPages}`, callback_data: CB.IOU_PAGE_NOOP });
    if (safePage < totalPages) {
      pager.push({ text: "Next →", callback_data: `${CB.IOU_LIST}${safePage + 1}` });
    }
    rows.push(pager);
  }

  rows.push([{ text: "+ Record Lent", callback_data: CB.IOU_NEW }]);
  rows.push([
    { text: "Refresh", callback_data: `${CB.IOU_LIST}${safePage}` },
    { text: "← Home", callback_data: CB.NAV_HOME },
  ]);
  return { markup: { inline_keyboard: rows }, page: safePage, totalPages };
}

export function iouPersonDetailKeyboard(params: {
  personKey: string;
  ious: PersonalIouRecord[];
  page: number;
}): InlineKeyboardMarkup {
  const { personKey, ious, page } = params;
  if (ious.length === 1) {
    return individualIouKeyboard(ious[0], page);
  }

  const totalRem = ious.reduce((sum, item) => sum + iouRemainingPaise(item), 0);
  const shortKey = personKey.slice(0, 32);

  const rows: InlineKeyboardButton[][] = [
    [
      {
        text: `Mark All Repaid · ${formatINR(totalRem)}`,
        callback_data: `${CB.IOU_PERSON_PAID}${shortKey}:${page}`,
      },
    ],
  ];

  const entryBtns: InlineKeyboardButton[] = ious.slice(0, 6).map((iou) => ({
    text: `${formatINRCompact(iouRemainingPaise(iou))} · ${truncateLabel(iou.note, 11)}`,
    callback_data: `${CB.IOU_VIEW}${iou.id}:${page}`,
  }));
  for (let i = 0; i < entryBtns.length; i += 2) {
    rows.push(entryBtns.slice(i, i + 2));
  }

  rows.push([
    { text: "Remind All", callback_data: `${CB.IOU_PERSON_REMIND}${shortKey}` },
    { text: "← Owed to You", callback_data: `${CB.IOU_LIST}${page}` },
  ]);

  return { inline_keyboard: rows };
}

export function individualIouKeyboard(iou: PersonalIouRecord, page = 1): InlineKeyboardMarkup {
  const rem = iouRemainingPaise(iou);
  return {
    inline_keyboard: [
      [{ text: `Mark Repaid · ${formatINR(rem)}`, callback_data: `${CB.IOU_PAID}${iou.id}:${page}` }],
      [
        { text: "Remind", callback_data: `${CB.IOU_REMIND}${iou.id}` },
        { text: "← Owed to You", callback_data: `${CB.IOU_LIST}${page}` },
      ],
    ],
  };
}

export function iouClearedKeyboard(
  iouId: string,
  page?: number,
  undoToken?: string
): InlineKeyboardMarkup {
  const undoBtn: InlineKeyboardButton = {
    text: "Undo",
    callback_data: undoToken
      ? `${CB.IOU_REPAY_UNDO}${undoToken}`
      : page
        ? `${CB.IOU_UNPAID}${iouId}:${page}`
        : `${CB.IOU_UNPAID}${iouId}`,
  };
  if (page !== undefined) {
    return {
      inline_keyboard: layoutTwoButtons(undoBtn, {
        text: "← Owed to You",
        callback_data: `${CB.IOU_LIST}${page}`,
      }),
    };
  }
  return { inline_keyboard: [[undoBtn]] };
}

export function iouRepaymentUndoKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Undo Repayment", callback_data: `${CB.IOU_REPAY_UNDO}${token}` }],
      [{ text: "View Owed to You", callback_data: CB.DASH_OWED }],
    ],
  };
}

// ==========================================
// Running Casebook Ledgers (/ledger & solo topics)
// ==========================================

function trackerButtonLabel(tracker: Pick<PersonalTrackerRecord, "name" | "tag">): string {
  const name = tracker.name?.trim();
  if (name) return name;
  return tracker.tag.replace(/^#+/, "") || "Ledger";
}

export function ledgerFilterToCode(filter: LedgerEntryFilter): "A" | "P" | "C" | "D" {
  switch (filter) {
    case "PENDING":
      return "P";
    case "CLEARED":
      return "C";
    case "DEPOSIT":
      return "D";
    default:
      return "A";
  }
}

export function parseLedgerFilterCode(code?: string): LedgerEntryFilter {
  switch ((code || "A").toUpperCase()) {
    case "P":
      return "PENDING";
    case "C":
      return "CLEARED";
    case "D":
      return "DEPOSIT";
    default:
      return "ALL";
  }
}

export function trackersOverviewKeyboard(
  trackers: (PersonalTrackerRecord & { total_paise: number })[],
  archivedCount = 0
): InlineKeyboardMarkup {
  const btns: InlineKeyboardButton[] = trackers.slice(0, 12).map((t) => ({
    text: `${truncateLabel(trackerButtonLabel(t), 14)} · ${formatINRCompact(t.total_paise)}`,
    callback_data: `${CB.TRK_VIEW}${t.id}`,
  }));
  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < btns.length; i += 2) {
    rows.push(btns.slice(i, i + 2));
  }
  const manageRow: InlineKeyboardButton[] = [
    { text: "+ New Ledger", callback_data: CB.TRK_NEW },
  ];
  if (archivedCount > 0) {
    manageRow.push({ text: `Archived (${archivedCount})`, callback_data: CB.TRK_ARCH_LIST });
  }
  rows.push(manageRow);
  rows.push(
    trackers.length > 0
      ? [
          { text: "Refresh", callback_data: CB.TRK_LIST },
          { text: "← Home", callback_data: CB.NAV_HOME },
        ]
      : [{ text: "← Home", callback_data: CB.NAV_HOME }]
  );
  return { inline_keyboard: rows };
}

export function trackerDashboardKeyboard(
  tracker: PersonalTrackerRecord,
  includeBackToList = false
): InlineKeyboardMarkup {
  const linkLabel =
    tracker.include_in_monthly === 1 ? "Link Balance: On" : "Link Balance: Off";
  const rows: InlineKeyboardButton[][] = [
    [
      { text: "+ Expense", callback_data: `${CB.TRK_ADD_EXP}${tracker.id}` },
      { text: "+ Deposit", callback_data: `${CB.TRK_ADD_DEP}${tracker.id}` },
      { text: "+ Note/Paste", callback_data: `${CB.TRK_ADD_NOTE}${tracker.id}` },
    ],
    [
      { text: "Entries", callback_data: `${CB.TRK_HIST}${tracker.id}:1:A` },
      { text: linkLabel, callback_data: `${CB.TRK_MONTHLY}${tracker.id}` },
    ],
    [
      { text: "Budget", callback_data: `${CB.TRK_BUDGET_OPEN}${tracker.id}` },
      { text: "Export CSV", callback_data: `${CB.TRK_CSV}${tracker.id}` },
      { text: "Manage", callback_data: `${CB.TRK_MANAGE}${tracker.id}` },
    ],
  ];
  if (includeBackToList) {
    rows.push([
      { text: "Refresh", callback_data: `${CB.TRK_REF}${tracker.id}` },
      { text: "← Ledgers", callback_data: CB.TRK_LIST },
    ]);
  } else {
    rows.push([{ text: "Refresh", callback_data: `${CB.TRK_REF}${tracker.id}` }]);
  }
  return { inline_keyboard: rows };
}

export function trackerManageKeyboard(trackerId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Archive Ledger", callback_data: `${CB.TRK_ARCH_CONFIRM}${trackerId}` }],
      [{ text: "Soft Detach (Keep Personal)", callback_data: `${CB.TRK_DETACH_CONFIRM}${trackerId}` }],
      [{ text: "Delete Ledger", callback_data: `${CB.TRK_DEL_CONFIRM}${trackerId}` }],
      [{ text: "← Back to Ledger", callback_data: `${CB.TRK_VIEW}${trackerId}` }],
    ],
  };
}

export function trackerHistoryKeyboard(params: {
  trackerId: number;
  page: number;
  totalPages: number;
  filter?: LedgerEntryFilter;
  entries?: TrackerEntryRecord[];
}): InlineKeyboardMarkup {
  const { trackerId, page, totalPages, filter = "ALL", entries = [] } = params;
  const code = ledgerFilterToCode(filter);
  const rows: InlineKeyboardButton[][] = [];

  const filters: [LedgerEntryFilter, string, "A" | "P" | "C" | "D"][] = [
    ["ALL", "All", "A"],
    ["PENDING", "Pending", "P"],
    ["CLEARED", "Cleared", "C"],
    ["DEPOSIT", "Deposits", "D"],
  ];
  rows.push(
    filters.map(([f, label, fCode]) => ({
      text: filter === f ? `• ${label}` : label,
      callback_data: `${CB.TRK_HIST}${trackerId}:1:${fCode}`,
    }))
  );

  for (const e of entries.slice(0, 6)) {
    let label: string;
    if (e.kind === "DEPOSIT" || e.ledger_status === "DEPOSIT") {
      label = `+${formatINRCompact(e.amount_paise)} · ${truncateLabel(e.description, 20)}`;
    } else if (e.kind === "NOTE" || e.ledger_status === "NOTE") {
      label = `Note · ${truncateLabel(e.description, 24)}`;
    } else if (e.ledger_status === "CLEARED") {
      label = `Cleared · ${formatINRCompact(e.amount_paise)} · ${truncateLabel(e.description, 14)}`;
    } else {
      label = `Pending · ${formatINRCompact(e.amount_paise)} · ${truncateLabel(e.description, 14)}`;
    }
    rows.push([
      {
        text: label,
        callback_data: `${CB.TRK_ENTRY_VIEW}${trackerId}:${e.id}:${page}:${code}`,
      },
    ]);
  }

  if (totalPages > 1) {
    const pager: InlineKeyboardButton[] = [];
    if (page > 1) {
      pager.push({
        text: "← Prev",
        callback_data: `${CB.TRK_HIST}${trackerId}:${page - 1}:${code}`,
      });
    }
    pager.push({ text: `Page ${page} / ${totalPages}`, callback_data: CB.TRK_HIST_NOOP });
    if (page < totalPages) {
      pager.push({
        text: "Next →",
        callback_data: `${CB.TRK_HIST}${trackerId}:${page + 1}:${code}`,
      });
    }
    rows.push(pager);
  }
  rows.push([
    { text: "← Back to Ledger", callback_data: `${CB.TRK_VIEW}${trackerId}` },
    { text: "Export CSV", callback_data: `${CB.TRK_CSV}${trackerId}` },
  ]);
  return { inline_keyboard: rows };
}

export function trackerEntryDetailKeyboard(params: {
  trackerId: number;
  entry: TrackerEntryRecord;
  page: number;
  filter: LedgerEntryFilter;
}): InlineKeyboardMarkup {
  const { trackerId, entry, page, filter } = params;
  const code = ledgerFilterToCode(filter);
  const isExpense = entry.kind !== "DEPOSIT" && entry.kind !== "NOTE";
  const rows: InlineKeyboardButton[][] = [];

  if (isExpense) {
    const toggleLabel =
      entry.ledger_status === "CLEARED" ? "Mark Pending" : "Mark Cleared";
    rows.push([
      {
        text: toggleLabel,
        callback_data: `${CB.TRK_ENTRY_TOGGLE}${trackerId}:${entry.id}:${page}:${code}`,
      },
      {
        text: "Delete Entry",
        callback_data: `${CB.TRK_ENTRY_DEL}${trackerId}:${entry.id}:${page}:${code}`,
      },
    ]);
  } else {
    rows.push([
      {
        text: "Delete Entry",
        callback_data: `${CB.TRK_ENTRY_DEL}${trackerId}:${entry.id}:${page}:${code}`,
      },
    ]);
  }

  rows.push([
    { text: "← Entries", callback_data: `${CB.TRK_HIST}${trackerId}:${page}:${code}` },
    { text: "← Ledger", callback_data: `${CB.TRK_VIEW}${trackerId}` },
  ]);
  return { inline_keyboard: rows };
}

export function ledgerImportConfirmKeyboard(
  token: string,
  count: number
): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: `Confirm Import (${count})`, callback_data: `${CB.TRK_IMPORT_OK}${token}` },
        { text: "Cancel", callback_data: `${CB.TRK_IMPORT_NO}${token}` },
      ],
    ],
  };
}

export function trackerBudgetKeyboard(tracker: PersonalTrackerRecord): InlineKeyboardMarkup {
  const presets: [string, number][] = [
    ["₹10k", 1000000],
    ["₹25k", 2500000],
    ["₹50k", 5000000],
    ["₹1L", 10000000],
  ];
  const rows: InlineKeyboardButton[][] = [
    presets.map(([label, paise]) => ({
      text: tracker.target_budget_paise === paise ? `• ${label}` : label,
      callback_data: `${CB.TRK_BUDGET_SET}${tracker.id}:${paise}`,
    })),
  ];

  const customRow: InlineKeyboardButton[] = [
    { text: "Custom Amount", callback_data: `${CB.TRK_BUDGET_CUSTOM}${tracker.id}` },
  ];
  if (tracker.target_budget_paise > 0) {
    customRow.push({ text: "Remove Budget", callback_data: `${CB.TRK_BUDGET_SET}${tracker.id}:0` });
  }
  rows.push(customRow);
  rows.push([{ text: "← Back to Ledger", callback_data: `${CB.TRK_VIEW}${tracker.id}` }]);
  return { inline_keyboard: rows };
}

export function trackerArchiveConfirmKeyboard(trackerId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Confirm Archive", callback_data: `${CB.TRK_ARCHIVE}${trackerId}` }],
      [{ text: "Cancel", callback_data: `${CB.TRK_MANAGE}${trackerId}` }],
    ],
  };
}

export function trackerDetachConfirmKeyboard(trackerId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Confirm Soft Detach", callback_data: `${CB.TRK_DETACH}${trackerId}` }],
      [{ text: "Cancel", callback_data: `${CB.TRK_MANAGE}${trackerId}` }],
    ],
  };
}

export function trackerDeleteConfirmKeyboard(trackerId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Detach Entries & Delete Ledger", callback_data: `${CB.TRK_DEL_KEEP}${trackerId}` }],
      [{ text: "Delete Ledger & Entries", callback_data: `${CB.TRK_DEL_ALL}${trackerId}` }],
      [{ text: "Cancel", callback_data: `${CB.TRK_MANAGE}${trackerId}` }],
    ],
  };
}

export function archivedTrackersKeyboard(
  archived: (PersonalTrackerRecord & { total_paise: number })[]
): InlineKeyboardMarkup {
  const btns: InlineKeyboardButton[] = archived.slice(0, 12).map((t) => ({
    text: `${truncateLabel(trackerButtonLabel(t), 14)} · ${formatINRCompact(t.total_paise)}`,
    callback_data: `${CB.TRK_ARCH_VIEW}${t.id}`,
  }));
  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < btns.length; i += 2) {
    rows.push(btns.slice(i, i + 2));
  }
  rows.push([{ text: "← Active Ledgers", callback_data: CB.TRK_LIST }]);
  return { inline_keyboard: rows };
}

export function archivedTrackerDetailKeyboard(trackerId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Restore Ledger", callback_data: `${CB.TRK_RESTORE}${trackerId}` }],
      [{ text: "Delete Permanently", callback_data: `${CB.TRK_DEL_CONFIRM}${trackerId}` }],
      [
        { text: "Export CSV", callback_data: `${CB.TRK_CSV}${trackerId}` },
        { text: "← Archived", callback_data: CB.TRK_ARCH_LIST },
      ],
    ],
  };
}

export function ledgerPromptCancelKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Cancel", callback_data: `${CB.TRK_PROMPT_CANCEL}${token}` }]],
  };
}
