// Wayfare v3.11 Inline Keyboard Builders
// Every callback_data string is strictly <= 64 UTF-8 bytes (verified by Vitest suite).
//
// Compact Mobile-First Layout Policy:
// - Primary actions & destructive confirmations sit on dedicated full-width rows.
// - Short non-destructive actions pair cleanly in 2-column rows to keep mobile cards crisp & minimal.
// - Pickers use compact 3x3 or 2-column grids with a clean footer row.

import { CATEGORIES } from "../config/categories";
import { CB, IOU_PAGE_SIZE, SETTLEMENTS_PAGE_SIZE } from "../config/constants";
import { iouRemainingPaise } from "../db/ious";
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
  SettlementRecord,
} from "../types/domain";
import { InlineKeyboardButton, InlineKeyboardMarkup } from "../types/telegram";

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
    [{ text: "+ Record Expense", callback_data: `${CB.REC_START}P` }],
    [
      { text: "This Month Log", callback_data: CB.DASH_MONTH },
      { text: `Active Events (${activeEventsCount})`, callback_data: CB.DASH_TRIPS },
    ],
  ];
  if (owedOpenCount > 0) {
    rows.push([
      { text: `Owed to You (${owedOpenCount})`, callback_data: CB.DASH_OWED },
      { text: "Export CSV", callback_data: CB.DASH_CSV },
    ]);
    rows.push([{ text: "Refresh", callback_data: CB.DASH_REF }]);
  } else {
    rows.push([
      { text: "Refresh", callback_data: CB.DASH_REF },
      { text: "Export CSV", callback_data: CB.DASH_CSV },
    ]);
  }
  return { inline_keyboard: rows };
}

// Interactive Active Events picker (full-width rows -> opens Event Status in place)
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
      [{ text: "+ Record Expense", callback_data: `${CB.REC_START}P` }],
      [
        { text: "Active Events", callback_data: CB.DASH_TRIPS },
        { text: "This Month Log", callback_data: CB.DASH_MONTH },
      ],
      [{ text: "Help & Entry Guide", callback_data: CB.OPEN_HELP }],
    ],
  };
}

// Compact 2x2 period switcher
export function periodSummaryKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Today", callback_data: CB.VIEW_TODAY },
        { text: "This Week", callback_data: CB.VIEW_WEEK },
      ],
      [
        { text: "This Month", callback_data: CB.VIEW_MONTH },
        { text: "Export CSV", callback_data: CB.DASH_CSV },
      ],
    ],
  };
}

// Two-Tier /help Quick-Start -> simple 1-step expand
export function helpQuickKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Expand Full Command Guide", callback_data: CB.OPEN_HELP_FULL }]],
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
      { text: "Config Menu", callback_data: CB.CFG_VIEW },
      { text: "Entry Guide", callback_data: CB.OPEN_HELP }
    ),
  };
}

// /config Linked Chat Settings Panel -> compact 2-column grid + full-width footer
export function configPanelKeyboard(remindersOn: boolean): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Verify Topics", callback_data: CB.CFG_VERIFY },
        { text: "Re-pin Dashboards", callback_data: CB.CFG_REPIN },
      ],
      [
        { text: `Split Nudges: ${remindersOn ? "ON" : "OFF"} ↻`, callback_data: CB.CFG_NUDGE },
        { text: "Sync / Menu", callback_data: CB.CFG_SYNC_MENU },
      ],
      [{ text: "Relink / Change Chat", callback_data: CB.CFG_RELINK }],
    ],
  };
}

// /config Relink view -> 1-step Back to Linked Chat Config
export function configRelinkKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "← Back to Config", callback_data: CB.CFG_VIEW }]],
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

// Compact Personal Expense Slip -> 2 rows max
export function personalSlipKeyboard(
  txId: string,
  method: PaymentMethod,
  receiptUrl?: string | null
): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [
    [
      { text: "Category", callback_data: `${CB.TX_CAT_OPEN}${txId}` },
      { text: `Method: ${method} ↻`, callback_data: `${CB.TX_METHOD}${txId}` },
    ],
  ];
  if (receiptUrl) {
    rows.push([
      { text: "View Receipt ↗", url: receiptUrl },
      { text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` },
    ]);
  } else {
    rows.push([{ text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` }]);
  }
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

export function txDraftMethodKeyboard(token: string, scope: DraftScope): InlineKeyboardMarkup {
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

  return {
    inline_keyboard: [
      [
        { text: "UPI", callback_data: `${CB.DFT_SAVE}${token}:PU` },
        { text: "Cash", callback_data: `${CB.DFT_SAVE}${token}:PC` },
        { text: "Card", callback_data: `${CB.DFT_SAVE}${token}:PD` },
      ],
      [{ text: "Skip · Save as UPI", callback_data: `${CB.DFT_SAVE}${token}:PU` }],
      navRow,
    ],
  };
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

// Members panel: single Refresh button directly from /members, or 2 short buttons side-by-side when opened from Event Status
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

// Retroactive full-group expense prompt -> 2 long confirmation buttons stacked vertically
export function retroSplitKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Include in Previous Expenses", callback_data: `${CB.MEM_RETRO_YES}${token}` }],
      [{ text: "New Expenses Only", callback_data: `${CB.MEM_RETRO_NO}${token}` }],
    ],
  };
}

// 2 short buttons side-by-side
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

// 3 buttons -> strictly vertical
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

// 2 long buttons -> strictly vertical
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

// Confirmation / destructive pair -> always vertical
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

// Event Status / Pool Pinned Dashboard -> unified + Record Expense + compact 2-column rows
export function poolStatusKeyboard(eventId: number, isOwnerContext = true): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [
    [{ text: "+ Record Expense", callback_data: `${CB.REC_START}E:${eventId}` }],
  ];
  if (isOwnerContext) {
    rows.push(
      [
        { text: "Calculate Settlement", callback_data: `${CB.NAV_SETTLE}${eventId}` },
        { text: "Event Members", callback_data: `${CB.NAV_MEMBERS}${eventId}` },
      ],
      [
        { text: "Shareable Report", callback_data: `${CB.TRIP_REPORT}${eventId}` },
        { text: "Refresh", callback_data: `${CB.REF_POOL}${eventId}` },
      ]
    );
  } else {
    rows.push(
      [
        { text: "Calculate Settlement", callback_data: `${CB.NAV_SETTLE}${eventId}` },
        { text: "Shareable Report", callback_data: `${CB.TRIP_REPORT}${eventId}` },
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
    text: "Shareable Report",
    callback_data: `${CB.TRIP_REPORT}${eventId}`,
  };
  const refreshBtn: InlineKeyboardButton = {
    text: "Refresh",
    callback_data: `${CB.REF_SETTLE}${eventId}`,
  };

  if (hasTransfers && isOwnerContext) {
    return {
      inline_keyboard: [
        [{ text: "Settlements", callback_data: `${CB.SET_LIST}${eventId}:1` }],
        [reportBtn, refreshBtn],
      ],
    };
  }

  return { inline_keyboard: [[reportBtn, refreshBtn]] };
}

// Paginated Pending Settlements Picker (5 per page, Prev / Page X / Y (noop) / Next only when multi-page)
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

// Individual Settlement Card -> 3 vertical buttons (Mark Paid, Mute/Unmute, ← Settlements; NO Send to Event Group)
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

// Cleared Settlement Card -> Undo + ← Settlements (2 short buttons side-by-side)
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

// Mirror Pairing (2-3 buttons -> vertical) & Active Control (4 buttons -> strictly vertical)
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

// Receipts — 2 buttons with long primary & destructive reject -> vertical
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

// Topic Onboarding (3 buttons -> vertical), Topic Closed (2 long buttons -> vertical)
export function topicOnboardingKeyboard(threadId: number, eventId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Set ₹10k Budget", callback_data: `${CB.EVT_CAP}${threadId}:1000000` }],
      [{ text: "Event Status", callback_data: `${CB.NAV_POOL}${eventId}` }],
      [{ text: "Disconnect Topic", callback_data: `${CB.EVT_UNTRACK}${threadId}` }],
    ],
  };
}

export function topicClosedKeyboard(eventId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Calculate Settlement", callback_data: `${CB.NAV_SETTLE}${eventId}` }],
      [{ text: "Shareable Report", callback_data: `${CB.TRIP_REPORT}${eventId}` }],
    ],
  };
}

// Automated Settlement Reminder Card -> 2 vertical buttons (NO Mute All; clean per-settlement Mute only)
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

export function manualReminderKeyboard(reminderId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Mark Resolved", callback_data: `${CB.REM_CLEAR}${reminderId}` }]],
  };
}

export function optInRestoreKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Turn Reminders Back On", callback_data: CB.OPT_ON }]],
  };
}

// Personal IOU Recorded Card -> 3 buttons -> strictly vertical
export function iouRecordedKeyboard(iou: PersonalIouRecord): InlineKeyboardMarkup {
  const rem = iouRemainingPaise(iou);
  return {
    inline_keyboard: [
      [{ text: `Mark Repaid · ${formatINR(rem)}`, callback_data: `${CB.IOU_PAID}${iou.id}` }],
      [{ text: `Method: ${iou.payment_method} ↻`, callback_data: `${CB.IOU_METHOD}${iou.id}` }],
      [{ text: "Undo", callback_data: `${CB.IOU_UNDO}${iou.id}` }],
    ],
  };
}

// Paginated /owed picker (5 per page; compact pagination row only when >1 page)
export function owedPickerKeyboard(params: {
  ious: PersonalIouRecord[];
  page: number;
}): { markup: InlineKeyboardMarkup; page: number; totalPages: number } {
  const totalPages = Math.max(1, Math.ceil(params.ious.length / IOU_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, params.page), totalPages);
  const start = (safePage - 1) * IOU_PAGE_SIZE;
  const slice = params.ious.slice(start, start + IOU_PAGE_SIZE);

  const rows: InlineKeyboardButton[][] = slice.map((iou) => {
    const rem = iouRemainingPaise(iou);
    const shortNote = iou.note.length > 18 ? `${iou.note.slice(0, 17)}…` : iou.note;
    return [
      {
        text: `${iou.person_label} · ${formatINR(rem)} — ${shortNote}`,
        callback_data: `${CB.IOU_VIEW}${iou.id}:${safePage}`,
      },
    ];
  });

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

// Individual IOU Card -> 3 buttons -> strictly vertical (simple 1-step Back to Owed to You)
export function individualIouKeyboard(iou: PersonalIouRecord, page = 1): InlineKeyboardMarkup {
  const rem = iouRemainingPaise(iou);
  return {
    inline_keyboard: [
      [{ text: `Mark Repaid · ${formatINR(rem)}`, callback_data: `${CB.IOU_PAID}${iou.id}:${page}` }],
      [{ text: "Remind in Reminders", callback_data: `${CB.IOU_REMIND}${iou.id}` }],
      [{ text: "← Owed to You", callback_data: `${CB.IOU_LIST}${page}` }],
    ],
  };
}

// IOU Repaid Confirmation -> 2 short non-destructive buttons side-by-side when opened from /owed, or single Undo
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

// /repaid Confirmation -> Undo Repayment + View Owed to You (vertical, destructive-adjacent)
export function iouRepaymentUndoKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Undo Repayment", callback_data: `${CB.IOU_REPAY_UNDO}${token}` }],
      [{ text: "View Owed to You", callback_data: CB.DASH_OWED }],
    ],
  };
}
