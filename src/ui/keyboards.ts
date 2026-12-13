// Wayfare v3.0 Inline Keyboard Builders
// Every callback_data string is strictly <= 64 UTF-8 bytes (verified by Vitest suite).

import { CATEGORIES } from "../config/categories";
import { CB } from "../config/constants";
import { formatINR } from "../domain/money";
import {
  KittyMethod,
  MirrorMode,
  ParticipantRecord,
  PaymentMethod,
  PaymentSource,
  SettlementRecord,
  Tone,
} from "../types/domain";
import { InlineKeyboardButton, InlineKeyboardMarkup } from "../types/telegram";

export function dashboardKeyboard(activeTripsCount: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Refresh", callback_data: CB.DASH_REF },
        { text: "This Month Log", callback_data: CB.DASH_MONTH },
      ],
      [
        { text: `Active Trips (${activeTripsCount})`, callback_data: CB.DASH_TRIPS },
        { text: "Export CSV", callback_data: CB.DASH_CSV },
      ],
    ],
  };
}

export function periodSummaryKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "This Week", callback_data: CB.VIEW_WEEK },
        { text: "This Month", callback_data: CB.VIEW_MONTH },
        { text: "Export CSV", callback_data: CB.DASH_CSV },
      ],
    ],
  };
}

export function personalSlipKeyboard(
  txId: string,
  method: PaymentMethod,
  receiptUrl?: string | null
): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [
    [
      { text: "Category", callback_data: `${CB.TX_CAT_OPEN}${txId}` },
      { text: `Method: ${method} ↻`, callback_data: `${CB.TX_METHOD}${txId}` },
      { text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` },
    ],
  ];
  if (receiptUrl) {
    rows.push([{ text: "View Receipt ↗", url: receiptUrl }]);
  }
  return { inline_keyboard: rows };
}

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
    paymentSource === "KITTY"
      ? `Kitty (${paymentMethod})`
      : "Pocket";

  const topRow: InlineKeyboardButton[] = [];
  if (paymentSource === "PERSONAL") {
    topRow.push({ text: `Payer: ${payerLabel} ↻`, callback_data: `${CB.TX_PAYER_CYC}${txId}` });
  }
  topRow.push({ text: `Source: ${sourceLabel} ↻`, callback_data: `${CB.TX_SOURCE}${txId}` });

  const rows: InlineKeyboardButton[][] = [topRow];

  if (pendingApproval) {
    rows.push([
      { text: "Category", callback_data: `${CB.TX_CAT_OPEN}${txId}` },
      { text: "Split Details", callback_data: `${CB.TX_SPLIT}${txId}` },
    ]);
    rows.push([
      { text: "Confirm & Publish", callback_data: `${CB.TX_APPROVE}${txId}` },
      { text: "Reject", callback_data: `${CB.TX_REJECT}${txId}` },
    ]);
  } else {
    rows.push([
      { text: "Category", callback_data: `${CB.TX_CAT_OPEN}${txId}` },
      { text: "Split Details", callback_data: `${CB.TX_SPLIT}${txId}` },
      { text: "Undo", callback_data: `${CB.TX_UNDO}${txId}` },
    ]);
  }

  if (receiptUrl) {
    rows.push([{ text: "View Receipt ↗", url: receiptUrl }]);
  }
  return { inline_keyboard: rows };
}

export function tripSlipMirrorKeyboard(params: {
  txId: string;
  hasReceipt: boolean;
  mirrorReceiptUrl?: string | null;
}): InlineKeyboardMarkup {
  const row: InlineKeyboardButton[] = [
    { text: "Split Details", callback_data: `${CB.TX_SPLIT}${params.txId}` },
  ];
  if (params.hasReceipt) {
    if (params.mirrorReceiptUrl) {
      row.push({ text: "View Receipt ↗", url: params.mirrorReceiptUrl });
    } else {
      row.push({ text: "View Receipt", callback_data: `${CB.RCPT_SHOW}${params.txId}` });
    }
  }
  return { inline_keyboard: [row] };
}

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
  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < participants.length; i += 2) {
    rows.push(
      participants.slice(i, i + 2).map((p) => ({
        text: p.display_name,
        callback_data: `${CB.TX_PAYER_SET}${txId}:${p.id}`,
      }))
    );
  }
  rows.push([{ text: "← Back", callback_data: `${CB.TX_CAT_BACK}${txId}` }]);
  return { inline_keyboard: rows };
}

export function depositOwnerKeyboard(depId: string, method: KittyMethod): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: `Method: ${method} ↻`, callback_data: `${CB.DEP_METHOD}${depId}` },
        { text: "Undo", callback_data: `${CB.DEP_UNDO}${depId}` },
      ],
    ],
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

export function auditRestoreKeyboard(refType: "TX" | "DEP" | "SWP" | "ADJ", refId: string): InlineKeyboardMarkup {
  const prefix =
    refType === "TX"
      ? CB.TX_RESTORE
      : refType === "DEP"
        ? CB.DEP_RESTORE
        : refType === "SWP"
          ? CB.SWP_RESTORE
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
    inline_keyboard: [
      [{ text: `Log ${formatINR(deficitPaise)} ${method} Deposit`, callback_data: `${CB.SF_DEP_PICK}${token}` }],
      [{ text: "Keep Temporary Deficit", callback_data: `${CB.SF_KEEP}${token}` }],
    ],
  };
}

export function shortfallMemberPickerKeyboard(
  token: string,
  participants: ParticipantRecord[],
  forDeposit: boolean
): InlineKeyboardMarkup {
  const prefix = forDeposit ? CB.SF_DEP_EXEC : CB.SF_SPLIT;
  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < participants.length; i += 2) {
    rows.push(
      participants.slice(i, i + 2).map((p) => ({
        text: p.display_name,
        callback_data: `${prefix}${token}:${p.id}`,
      }))
    );
  }
  rows.push([{ text: "Cancel", callback_data: `${CB.SF_KEEP}${token}` }]);
  return { inline_keyboard: rows };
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
    inline_keyboard: [[{ text: "Restore Trip", callback_data: `${CB.UNDO_WIPE}${eventId}` }]],
  };
}

// 3-Level Trip Navigation (Pool <-> Settlement <-> Transfer Detail)
export function poolStatusKeyboard(eventId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Calculate Settlement", callback_data: `${CB.NAV_SETTLE}${eventId}` }],
      [
        { text: "Shareable Report", callback_data: `${CB.TRIP_REPORT}${eventId}` },
        { text: "Refresh", callback_data: `${CB.REF_POOL}${eventId}` },
      ],
    ],
  };
}

export function settlementOverviewKeyboard(
  eventId: number,
  transfers: SettlementRecord[]
): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = transfers.slice(0, 12).map((t) => [
    {
      text: `${t.from_label} → ${t.to_label} · ${formatINR(t.amount_paise)}`,
      callback_data: `${CB.NAV_SPLIT}${t.id}`,
    },
  ]);

  rows.push([{ text: "Shareable Report", callback_data: `${CB.TRIP_REPORT}${eventId}` }]);
  rows.push([
    { text: "Refresh", callback_data: `${CB.REF_SETTLE}${eventId}` },
    { text: "← Back", callback_data: `${CB.NAV_POOL}${eventId}` },
  ]);
  return { inline_keyboard: rows };
}

export function splitDetailUnpaidKeyboard(params: {
  settlementId: string;
  eventId: number;
  amountPaise: number;
  isOwnerContext: boolean;
}): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [];
  if (params.isOwnerContext) {
    rows.push([
      { text: `Mark Paid · ${formatINR(params.amountPaise)}`, callback_data: `${CB.PAY}${params.settlementId}` },
    ]);
    rows.push([{ text: "Post Reminder", callback_data: `${CB.REMIND_SET}${params.settlementId}` }]);
  }
  rows.push([{ text: "← Back", callback_data: `${CB.NAV_SETTLE}${params.eventId}` }]);
  return { inline_keyboard: rows };
}

export function splitDetailClearedKeyboard(params: {
  settlementId: string;
  eventId: number;
  includeBack: boolean;
  isOwnerContext: boolean;
}): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [];
  if (params.isOwnerContext) {
    rows.push([{ text: "Undo", callback_data: `${CB.UNDO_SET}${params.settlementId}` }]);
  }
  if (params.includeBack) {
    rows.push([{ text: "← Back", callback_data: `${CB.NAV_SETTLE}${params.eventId}` }]);
  }
  return { inline_keyboard: rows };
}

export function tripReportKeyboard(eventId: number, includeCsv: boolean): InlineKeyboardMarkup {
  if (!includeCsv) return { inline_keyboard: [] };
  return {
    inline_keyboard: [[{ text: "Export Trip CSV", callback_data: `${CB.TRIP_CSV}${eventId}` }]],
  };
}

// Mirror Pairing (M37) & Active Control (M37B)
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
        text: "Select Group",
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
      [{ text: `Mode: ${modeLabel} ↻`, callback_data: `${CB.MIR_MODE}${eventId}` }],
      [{ text: "Post Live Summary", callback_data: `${CB.MIR_POST}${eventId}` }],
      [{ text: "Unlink & Leave Group", callback_data: `${CB.MIR_UNLINK}${eventId}` }],
    ],
  };
}

// Receipts (M41, M42, M27)
export function receiptVerifyKeyboard(token: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Approve & Archive", callback_data: `${CB.RCPT_APPROVE}${token}` },
        { text: "Reject", callback_data: `${CB.RCPT_REJECT}${token}` },
      ],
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

// Topic Onboarding, Tone, Reminders
export function topicOnboardingKeyboard(threadId: number, eventId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "Set ₹10k Cap", callback_data: `${CB.EVT_CAP}${threadId}:1000000` },
        { text: "Trip Status", callback_data: `${CB.NAV_POOL}${eventId}` },
      ],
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

export function toneSelectorKeyboard(activeTone: Tone): InlineKeyboardMarkup {
  const tones: Tone[] = ["MINIMAL", "BOLD", "GENZ"];
  return {
    inline_keyboard: tones.map((t) => [
      {
        text: t === activeTone ? `${t} (Active)` : t,
        callback_data: `${CB.TONE}${t}`,
      },
    ]),
  };
}

export function splitReminderKeyboard(
  settlementId: string,
  eventId: number,
  eventTag: string,
  amountPaise: number
): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: `Mark Paid · ${formatINR(amountPaise)}`, callback_data: `${CB.PAY}${settlementId}` }],
      [
        { text: `Mute ${eventTag}`, callback_data: `${CB.OPT_MUTE}${eventId}` },
        { text: "Mute All", callback_data: CB.OPT_OFF },
      ],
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
