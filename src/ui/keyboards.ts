// Wayfare v3.12 Inline Keyboard Builders
// Every callback_data string is strictly <= 64 UTF-8 bytes (verified by Vitest suite).
//
// Compact Mobile-First Layout Policy:
// - Primary actions & destructive confirmations sit on dedicated full-width rows.
// - Short non-destructive actions pair cleanly in 2-column rows to keep mobile cards crisp & minimal.
// - Pickers use compact 3x3 or 2-column grids with a clean footer row.

import { CATEGORIES } from "../config/categories";
import { CB, IOU_PAGE_SIZE, SETTLEMENTS_PAGE_SIZE } from "../config/constants";
import { groupIousByPerson, iouRemainingPaise } from "../db/ious";
import { formatINR } from "../domain/money";
import {
  DraftScope,
  EventRecord,
  KittyMethod,
  MirrorMode,
  ParticipantRecord,
  PaymentMethod,
  PaymentSource,
  PersonalIouRecord,
  PersonalTrackerRecord,
  ReminderCadenceHours,
  SettlementRecord,
} from "../types/domain";
import { InlineKeyboardButton, InlineKeyboardMarkup } from "../types/telegram";
import { formatINRCompact, truncateLabel } from "./html";

const SHORT_PAIR_MAX_LEN = 16;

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

// Compact Monthly Dashboard keyboard (identical in DM & #Dashboard topic)
export function dashboardKeyboard(activeEventsCount: number, owedOpenCount = 0): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [
    [{ text: "➕ Record Expense", callback_data: `${CB.REC_START}P` }],
    [
      { text: "📅 Month Overview", callback_data: CB.DASH_MONTH },
      { text: `🎉 Events (${activeEventsCount})`, callback_data: CB.DASH_TRIPS },
    ],
  ];
  if (owedOpenCount > 0) {
    rows.push([
      { text: `💵 Owed (${owedOpenCount})`, callback_data: CB.DASH_OWED },
      { text: "📒 Ledgers", callback_data: CB.TRK_LIST },
    ]);
    rows.push([
      { text: "Refresh", callback_data: CB.DASH_REF },
      { text: "📦 Export CSV", callback_data: CB.DASH_CSV },
    ]);
  } else {
    rows.push([
      { text: "📒 Ledgers", callback_data: CB.TRK_LIST },
      { text: "📦 Export CSV", callback_data: CB.DASH_CSV },
    ]);
    rows.push([{ text: "Refresh", callback_data: CB.DASH_REF }]);
  }
  return { inline_keyboard: rows };
}

// Interactive Active Events picker (full-width rows -> opens Event Pool in place)
export function activeEventsKeyboard(events: EventRecord[]): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = events.slice(0, 10).map((e) => [
    {
      text: e.target_budget_paise > 0 ? `${e.tag} · ${formatINR(e.target_budget_paise)}` : e.tag,
      callback_data: `${CB.NAV_POOL}${e.id}`,
    },
  ]);
  return { inline_keyboard: rows };
}

// Configured /start launchpad -> primary + compact 2-col + guide
export function startActiveKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "➕ Record Expense", callback_data: `${CB.REC_START}P` }],
      [
        { text: "📒 Ledgers", callback_data: CB.TRK_LIST },
        { text: "🎉 Active Events", callback_data: CB.DASH_TRIPS },
      ],
      [
        { text: "📅 Month Overview", callback_data: CB.DASH_MONTH },
        { text: "❓ Command Guide", callback_data: CB.OPEN_HELP },
      ],
    ],
  };
}

// Compact 2x2 period switcher
export function periodSummaryKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "🌞 Today", callback_data: CB.VIEW_TODAY },
        { text: "📅 Last 7 Days", callback_data: CB.VIEW_WEEK },
      ],
      [
        { text: "📅 Month Overview", callback_data: CB.VIEW_MONTH },
        { text: "📦 Export CSV", callback_data: CB.DASH_CSV },
      ],
    ],
  };
}

// Two-Tier /help Quick-Start -> simple 1-step expand
export function helpQuickKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "❓ Expand Full Command Guide", callback_data: CB.OPEN_HELP_FULL }]],
  };
}

// Two-Tier /help Full Command Guide -> simple 1-step back to Quick Start
export function helpFullKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "← Quick Start", callback_data: CB.OPEN_HELP }]],
  };
}

// /config Ready card -> 2 short buttons side-by-side
export function configReadyKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: layoutTwoButtons(
      { text: "⚙️ Settings", callback_data: CB.CFG_VIEW },
      { text: "❓ Command Guide", callback_data: CB.OPEN_HELP }
    ),
  };
}

// Clean /config Settings Panel -> 2x2 mobile grid (zero automatic command-menu sync clutter)
export function configPanelKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Verify Topics", callback_data: CB.CFG_VERIFY },
        { text: "🖥️ Re-pin Dashboards", callback_data: CB.CFG_REPIN },
      ],
      [
        { text: "🔔 Reminders", callback_data: CB.CFG_REMINDERS },
        { text: "⚙️ Relink Chat", callback_data: CB.CFG_RELINK },
      ],
    ],
  };
}

// Dedicated Reminders Settings Panel (usable in #Reminders topic, DM, or via /config)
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
      { text: "Pin in #Reminders", callback_data: CB.REM_PIN_SETTINGS },
      { text: "Check Due Now", callback_data: CB.REM_RUN_NOW },
    ],
  ];

  if (includeBackToConfig) {
    rows.push([{ text: "← Back to Settings", callback_data: CB.CFG_VIEW }]);
  }

  return { inline_keyboard: rows };
}

// /config Relink view -> 1-step Back to Settings
export function configRelinkKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "← Back to Settings", callback_data: CB.CFG_VIEW }]],
  };
}

// /config Setup Incomplete -> 1-tap re-verification
export function configFailedKeyboard(targetChatId: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Re-check Setup", callback_data: `${CB.CFG_RECHECK}${targetChatId}` }]],
  };
}

// Personal /addbal Credit Slip -> 2 short buttons side-by-side
export function balanceAddedKeyboard(creditId: string, method: PaymentMethod): InlineKeyboardMarkup {
  return {
    inline_keyboard: layoutTwoButtons(
      { text: `Method: ${method} ↻`, callback_data: `${CB.BAL_METHOD}${creditId}` },
      { text: "Undo", callback_data: `${CB.BAL_UNDO}${creditId}` }
    ),
  };
}

// Personal /pocket & /budget Undo button
export function budgetUndoKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Undo", callback_data: `${CB.BUDGET_UNDO}${token}` }]],
  };
}

// Compact Personal Expense Slip -> Category / Method + Ledger routing / Undo
export function personalSlipKeyboard(
  txId: string,
  method: PaymentMethod,
  receiptUrl?: string | null,
  trackerTag?: string | null
): InlineKeyboardMarkup {
  const ledgerBtn: InlineKeyboardButton = {
    text: trackerTag ? `📒 ${truncateLabel(trackerTag, 12)}` : "📒 Ledger",
    callback_data: `${CB.TX_TRK_OPEN}${txId}`,
  };
  const rows: InlineKeyboardButton[][] = [
    [
      { text: "Category", callback_data: `${CB.TX_CAT_OPEN}${txId}` },
      { text: `Method: ${method} ↻`, callback_data: `${CB.TX_METHOD}${txId}` },
    ],
  ];
  if (receiptUrl) {
    rows.push([ledgerBtn, { text: "View Receipt ↗", url: receiptUrl }]);
    rows.push([{ text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` }]);
  } else {
    rows.push([ledgerBtn, { text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` }]);
  }
  return { inline_keyboard: rows };
}

// Saved Personal Slip -> In-place Ledger Routing Picker
export function txLedgerPickerKeyboard(
  txId: string,
  trackers: Pick<PersonalTrackerRecord, "id" | "tag">[],
  currentTrackerId?: number | null
): InlineKeyboardMarkup {
  const btns: InlineKeyboardButton[] = trackers.slice(0, 12).map((t) => ({
    text: currentTrackerId === t.id ? `• ${truncateLabel(t.tag, 14)}` : `📒 ${truncateLabel(t.tag, 13)}`,
    callback_data: `${CB.TX_TRK_SET}${txId}:${t.id}`,
  }));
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
    rows.push(
      pendingApproval
        ? [{ text: "Split Details", callback_data: `${CB.TX_SPLIT}${txId}` }]
        : [
            { text: "Split Details", callback_data: `${CB.TX_SPLIT}${txId}` },
            { text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` },
          ]
    );
  }

  if (pendingApproval) {
    rows.push([{ text: "Confirm & Publish", callback_data: `${CB.TX_APPROVE}${txId}` }]);
    rows.push([{ text: "Reject", callback_data: `${CB.TX_REJECT}${txId}` }]);
  } else if (hasPayerToggle) {
    if (receiptUrl) {
      rows.push([
        { text: "View Receipt ↗", url: receiptUrl },
        { text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` },
      ]);
    } else {
      rows.push([{ text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` }]);
    }
  } else if (receiptUrl) {
    rows.push([{ text: "View Receipt ↗", url: receiptUrl }]);
  }

  return { inline_keyboard: rows };
}

// Unified Event Group Slip keyboard (same clean interactive UI; server-side RBAC: Owner edits all, Members undo own)
export function tripSlipMirrorKeyboard(params: {
  txId: string;
  hasReceipt: boolean;
  mirrorReceiptUrl?: string | null;
  paymentSource?: PaymentSource;
  paymentMethod?: PaymentMethod;
  pendingApproval?: boolean;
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

  rows.push([splitBtn, undoBtn]);

  if (params.hasReceipt) {
    const receiptBtn: InlineKeyboardButton = params.mirrorReceiptUrl
      ? { text: "View Receipt ↗", url: params.mirrorReceiptUrl }
      : { text: "View Receipt", callback_data: `${CB.RCPT_SHOW}${params.txId}` };
    rows.push([receiptBtn]);
  }
  return { inline_keyboard: rows };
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
  ledgerOptions?: { currentLedgerTag?: string | null; showLedgerButton?: boolean }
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
  ];

  if (ledgerOptions?.showLedgerButton) {
    const destLabel = ledgerOptions.currentLedgerTag
      ? `📒 Ledger: ${truncateLabel(ledgerOptions.currentLedgerTag, 14)} ▾`
      : "📒 Ledger: Personal ▾";
    rows.push([{ text: destLabel, callback_data: `${CB.DFT_TRK_OPEN}${token}` }]);
  }

  rows.push(navRow);
  return { inline_keyboard: rows };
}

// Guided Step-3 -> In-place Ledger Destination Picker
export function txDraftLedgerPickerKeyboard(
  token: string,
  trackers: Pick<PersonalTrackerRecord, "id" | "tag">[],
  currentTrackerId?: number | null
): InlineKeyboardMarkup {
  const btns: InlineKeyboardButton[] = trackers.slice(0, 12).map((t) => ({
    text: currentTrackerId === t.id ? `• ${truncateLabel(t.tag, 14)}` : `📒 ${truncateLabel(t.tag, 13)}`,
    callback_data: `${CB.DFT_TRK_SET}${token}:${t.id}`,
  }));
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

// Members panel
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
        { text: "← Event Status", callback_data: `${CB.NAV_POOL}${eventId}` },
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

// Event Pool Pinned Dashboard -> unified ➕ Record Expense + compact 2-column rows
export function poolStatusKeyboard(eventId: number, isOwnerContext = true): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [
    [{ text: "➕ Record Expense", callback_data: `${CB.REC_START}E:${eventId}` }],
  ];
  if (isOwnerContext) {
    rows.push(
      [
        { text: "✅ Settlements", callback_data: `${CB.NAV_SETTLE}${eventId}` },
        { text: "⭐ Event Members", callback_data: `${CB.NAV_MEMBERS}${eventId}` },
      ],
      [
        { text: "📋 Overview Summary", callback_data: `${CB.TRIP_REPORT}${eventId}` },
        { text: "Refresh", callback_data: `${CB.REF_POOL}${eventId}` },
      ]
    );
  } else {
    rows.push(
      [
        { text: "✅ Settlements", callback_data: `${CB.NAV_SETTLE}${eventId}` },
        { text: "📋 Overview Summary", callback_data: `${CB.TRIP_REPORT}${eventId}` },
      ],
      [{ text: "Refresh", callback_data: `${CB.REF_POOL}${eventId}` }]
    );
  }
  return { inline_keyboard: rows };
}

// Settlement Summary -> compact controls
export function settlementOverviewKeyboard(
  eventId: number,
  hasTransfers: boolean,
  isOwnerContext = true
): InlineKeyboardMarkup {
  const reportBtn: InlineKeyboardButton = {
    text: "📋 Overview Summary",
    callback_data: `${CB.TRIP_REPORT}${eventId}`,
  };
  const refreshBtn: InlineKeyboardButton = {
    text: "Refresh",
    callback_data: `${CB.REF_SETTLE}${eventId}`,
  };

  if (hasTransfers && isOwnerContext) {
    return {
      inline_keyboard: [
        [{ text: "✅ Settlements", callback_data: `${CB.SET_LIST}${eventId}:1` }],
        [reportBtn, refreshBtn],
      ],
    };
  }

  return { inline_keyboard: [[reportBtn, refreshBtn]] };
}

// Paginated Pending Settlements Picker (5 per page)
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

export function mirrorPairingKeyboard(params: {
  token: string;
  mode: MirrorMode;
  botUsername: string | null;
}): InlineKeyboardMarkup {
  const modeLabel = params.mode === "COLLAB" ? "Collab" : "Read-Only";
  const shortCode = params.token.replace(/^MIR-/i, "");
  const rows: InlineKeyboardButton[][] = [
    [{ text: `Mode: ${modeLabel} ↻`, callback_data: `${CB.MIR_PMODE}${params.token}` }],
  ];
  if (params.botUsername) {
    rows.push([
      {
        text: "Select Event Group",
        url: `https://t.me/${params.botUsername}?startgroup=m_${shortCode}`,
      },
    ]);
  }
  rows.push([{ text: "Cancel", callback_data: `${CB.CANCEL}${params.token}` }]);
  return { inline_keyboard: rows };
}

export function mirrorActiveKeyboard(eventId: number, mode: MirrorMode): InlineKeyboardMarkup {
  const modeLabel = mode === "COLLAB" ? "Collab" : "Read-Only";
  return {
    inline_keyboard: [
      [
        { text: `Mode: ${modeLabel} ↻`, callback_data: `${CB.MIR_MODE}${eventId}` },
        { text: "Post Live Summary", callback_data: `${CB.MIR_POST}${eventId}` },
      ],
      [
        { text: "Test Connection", callback_data: `${CB.MIR_TEST}${eventId}` },
        { text: "Unlink & Leave", callback_data: `${CB.MIR_UNLINK}${eventId}` },
      ],
    ],
  };
}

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
    inline_keyboard: [[{ text: "Close ✕", callback_data: CB.RCPT_CLOSE }]],
  };
}

export function receiptJumpKeyboard(url: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Jump to Slip ↗", url }]],
  };
}

// Topic Onboarding -> lets owner switch a new #Topic into a Solo Long-Term Ledger in 1 tap!
export function topicOnboardingKeyboard(threadId: number, eventId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "💸 Set ₹10k Budget", callback_data: `${CB.EVT_CAP}${threadId}:1000000` },
        { text: "🌡️ Pool Info", callback_data: `${CB.NAV_POOL}${eventId}` },
      ],
      [{ text: "📒 Switch to Long-Term Ledger", callback_data: `${CB.EVT_AS_TRACKER}${threadId}` }],
      [{ text: "Disconnect Topic", callback_data: `${CB.EVT_UNTRACK}${threadId}` }],
    ],
  };
}

export function topicClosedKeyboard(eventId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "✅ Settlement Summary", callback_data: `${CB.NAV_SETTLE}${eventId}` }],
      [{ text: "📋 Overview Summary", callback_data: `${CB.TRIP_REPORT}${eventId}` }],
    ],
  };
}

// Redesigned Actionable Reminder Keyboards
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
    inline_keyboard: [[{ text: "🔔 Open Reminder Management", callback_data: CB.CFG_REMINDERS }]],
  };
}

// Personal IOU Recorded Card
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

// Clean Person-Grouped /owed Picker (compact 2-column person buttons — zero duplicate text)
export function owedPickerKeyboard(params: {
  ious: PersonalIouRecord[];
  page: number;
}): { markup: InlineKeyboardMarkup; page: number; totalPages: number } {
  const grouped = groupIousByPerson(params.ious);
  const pageSize = IOU_PAGE_SIZE * 2; // 10 people per page (5 compact 2-col rows)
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

  rows.push([{ text: "Refresh", callback_data: `${CB.IOU_LIST}${safePage}` }]);
  return { markup: { inline_keyboard: rows }, page: safePage, totalPages };
}

// Person Detail Keyboard (for a borrower with 2+ open IOUs; 1-entry borrowers use individualIouKeyboard directly)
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

  // Compact entry picker buttons (up to 6) to inspect/settle one entry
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

// Individual IOU Card -> compact primary + 2-col secondary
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

export function iouClearedKeyboard(iouId: string, page?: number): InlineKeyboardMarkup {
  const undoBtn: InlineKeyboardButton = {
    text: "Undo",
    callback_data: page ? `${CB.IOU_UNPAID}${iouId}:${page}` : `${CB.IOU_UNPAID}${iouId}`,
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

// Long-Term Ledgers Management Keyboards
export function trackersOverviewKeyboard(
  trackers: (PersonalTrackerRecord & { total_paise: number })[],
  archivedCount = 0
): InlineKeyboardMarkup {
  const btns: InlineKeyboardButton[] = trackers.slice(0, 12).map((t) => ({
    text: `${truncateLabel(t.tag, 13)} · ${formatINRCompact(t.total_paise)}`,
    callback_data: `${CB.TRK_VIEW}${t.id}`,
  }));
  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < btns.length; i += 2) {
    rows.push(btns.slice(i, i + 2));
  }
  const manageRow: InlineKeyboardButton[] = [
    { text: "➕ New Ledger", callback_data: CB.TRK_NEW },
  ];
  if (archivedCount > 0) {
    manageRow.push({ text: `🗄️ Archived (${archivedCount})`, callback_data: CB.TRK_ARCH_LIST });
  }
  rows.push(manageRow);
  if (trackers.length > 0) {
    rows.push([{ text: "Refresh", callback_data: CB.TRK_LIST }]);
  }
  return { inline_keyboard: rows };
}

export function trackerDashboardKeyboard(
  tracker: PersonalTrackerRecord,
  includeBackToList = false
): InlineKeyboardMarkup {
  const monthlyLabel =
    tracker.include_in_monthly === 1 ? "Monthly: ON ↻" : "Monthly: OFF ↻";
  const rows: InlineKeyboardButton[][] = [
    [{ text: "➕ Add Entry", callback_data: `${CB.REC_START}T:${tracker.id}` }],
    [
      { text: "📜 History", callback_data: `${CB.TRK_HIST}${tracker.id}:1` },
      { text: "💸 Budget", callback_data: `${CB.TRK_BUDGET_OPEN}${tracker.id}` },
    ],
    [
      { text: monthlyLabel, callback_data: `${CB.TRK_MONTHLY}${tracker.id}` },
      { text: "📦 Export CSV", callback_data: `${CB.TRK_CSV}${tracker.id}` },
    ],
  ];
  if (includeBackToList) {
    rows.push([
      { text: "← Ledgers", callback_data: CB.TRK_LIST },
      { text: "Refresh", callback_data: `${CB.TRK_REF}${tracker.id}` },
    ]);
    rows.push([{ text: "🗄️ Archive", callback_data: `${CB.TRK_ARCH_CONFIRM}${tracker.id}` }]);
  } else {
    rows.push([
      { text: "Refresh", callback_data: `${CB.TRK_REF}${tracker.id}` },
      { text: "🗄️ Archive", callback_data: `${CB.TRK_ARCH_CONFIRM}${tracker.id}` },
    ]);
  }
  return { inline_keyboard: rows };
}

export function trackerHistoryKeyboard(params: {
  trackerId: number;
  page: number;
  totalPages: number;
}): InlineKeyboardMarkup {
  const { trackerId, page, totalPages } = params;
  const rows: InlineKeyboardButton[][] = [];
  if (totalPages > 1) {
    const pager: InlineKeyboardButton[] = [];
    if (page > 1) {
      pager.push({ text: "← Prev", callback_data: `${CB.TRK_HIST}${trackerId}:${page - 1}` });
    }
    pager.push({ text: `Page ${page} / ${totalPages}`, callback_data: CB.TRK_HIST_NOOP });
    if (page < totalPages) {
      pager.push({ text: "Next →", callback_data: `${CB.TRK_HIST}${trackerId}:${page + 1}` });
    }
    rows.push(pager);
  }
  rows.push([
    { text: "← Back to Ledger", callback_data: `${CB.TRK_VIEW}${trackerId}` },
    { text: "📦 Export CSV", callback_data: `${CB.TRK_CSV}${trackerId}` },
  ]);
  return { inline_keyboard: rows };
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
    { text: "✏️ Custom Amount", callback_data: `${CB.TRK_BUDGET_CUSTOM}${tracker.id}` },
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
      [{ text: "🗄️ Confirm Archive", callback_data: `${CB.TRK_ARCHIVE}${trackerId}` }],
      [{ text: "Cancel", callback_data: `${CB.TRK_VIEW}${trackerId}` }],
    ],
  };
}

export function archivedTrackersKeyboard(
  archived: (PersonalTrackerRecord & { total_paise: number })[]
): InlineKeyboardMarkup {
  const btns: InlineKeyboardButton[] = archived.slice(0, 12).map((t) => ({
    text: `${truncateLabel(t.tag, 13)} · ${formatINRCompact(t.total_paise)}`,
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
      [{ text: "♻️ Restore Ledger", callback_data: `${CB.TRK_RESTORE}${trackerId}` }],
      [
        { text: "📦 Export CSV", callback_data: `${CB.TRK_CSV}${trackerId}` },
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
