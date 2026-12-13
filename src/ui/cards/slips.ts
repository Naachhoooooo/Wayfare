import { formatINR } from "../../domain/money";
import { PaymentMethod, PaymentSource } from "../../types/domain";
import { escapeHTML, formatDisplayDate, swissTable, SwissTableRow, truncateLabel } from "../html";

export function renderPersonalExpenseSlip(params: {
  txId: string;
  amountPaise: number;
  category: string;
  description: string;
  paymentMethod: PaymentMethod;
  expenseDate: string;
  hasReceipt: boolean;
  trackerTag?: string | null;
}): string {
  const rows: SwissTableRow[] = [
    { label: "Category", value: params.category },
    { label: "Method", value: params.paymentMethod },
    { label: "Date", value: formatDisplayDate(params.expenseDate) },
  ];
  if (params.trackerTag) {
    rows.unshift({ label: "Tracker", value: params.trackerTag });
  }
  if (params.hasReceipt) {
    rows.push({ label: "Receipt", value: "Attached" });
  }

  const badge = params.trackerTag ? escapeHTML(params.trackerTag) : "Personal";
  const lines = [
    `<b>${badge}</b> · <code>${escapeHTML(params.txId)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b> — ${escapeHTML(params.description)}`,
    ``,
    swissTable(rows),
  ];
  if (!params.hasReceipt) {
    lines.push(``, `<i>Reply with photo or PDF to archive receipt.</i>`);
  }
  return lines.join("\n");
}

export function renderTripExpenseSlip(params: {
  txId: string;
  amountPaise: number;
  category: string;
  description: string;
  payerLabel: string;
  eventTag: string;
  paymentSource: PaymentSource;
  paymentMethod: PaymentMethod;
  splitAmountsPaise: number[];
  hasReceipt: boolean;
  pendingSubmitter?: string;
  forEventGroup?: boolean;
}): string {
  const count = Math.max(1, params.splitAmountsPaise.length);
  const minAmt = params.splitAmountsPaise.length > 0 ? Math.min(...params.splitAmountsPaise) : params.amountPaise;
  const maxAmt = params.splitAmountsPaise.length > 0 ? Math.max(...params.splitAmountsPaise) : params.amountPaise;
  const splitValue =
    minAmt === maxAmt
      ? `${count}× ${formatINR(minAmt)}`
      : `${count} ways (${formatINR(minAmt)}–${formatINR(maxAmt)})`;

  const sourceRow: SwissTableRow =
    params.paymentSource === "KITTY"
      ? { label: "Paid From", value: `Pool (${params.paymentMethod})` }
      : { label: "Paid By", value: params.payerLabel };

  const rows: SwissTableRow[] = [
    { label: "Category", value: params.category },
    sourceRow,
    { label: "Event", value: params.eventTag },
    { label: "Split", value: splitValue },
  ];
  if (params.hasReceipt) {
    rows.push({ label: "Receipt", value: "Attached" });
  }

  const header = params.pendingSubmitter
    ? `<b>Pending Verification</b> · <code>${escapeHTML(params.txId)}</code>\n<i>Submitted in Event Group by ${escapeHTML(params.pendingSubmitter)}</i>`
    : `<b>Expense</b> · <code>${escapeHTML(params.txId)}</code>`;

  const lines = [
    header,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b> — ${escapeHTML(params.description)}`,
    ``,
    swissTable(rows),
  ];

  if (!params.pendingSubmitter && !params.hasReceipt && !params.forEventGroup) {
    lines.push(``, `<i>Reply with photo or PDF to archive receipt.</i>`);
  }

  return lines.join("\n");
}

export function renderCollabPendingAck(params: {
  txId: string;
  amountPaise: number;
  description: string;
  submitterLabel: string;
}): string {
  return [
    `<b>Submitted for Approval</b> · <code>${escapeHTML(params.txId)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b> — ${escapeHTML(params.description)}`,
    `<i>Submitted by ${escapeHTML(params.submitterLabel)} · Waiting for Event Manager confirmation.</i>`,
  ].join("\n");
}

export function renderPeriodSummaryCard(params: {
  title: string;
  subtitle: string;
  totalPaise: number;
  entries: { expense_date: string; category: string; description: string; amount_paise: number; payment_method: string }[];
}): string {
  const countLabel = `${params.entries.length} ${params.entries.length === 1 ? "entry" : "entries"}`;

  if (params.entries.length === 0) {
    return [
      `<b>${escapeHTML(params.title)}</b> · <code>${escapeHTML(params.subtitle)}</code>`,
      ``,
      `<b>${escapeHTML(formatINR(0))}</b>  <i>0 entries</i>`,
      `<i>No expenses recorded in this period.</i>`,
    ].join("\n");
  }

  const rows = params.entries
    .slice(0, 15)
    .map(
      (e) =>
        `• <code>${escapeHTML(e.expense_date.slice(5))}</code> · ${escapeHTML(truncateLabel(e.description, 22))} · <b>${escapeHTML(formatINR(e.amount_paise))}</b> <i>(${escapeHTML(e.category)})</i>`
    )
    .join("\n");

  const body = params.entries.length > 8 ? `<blockquote expandable>${rows}</blockquote>` : rows;

  return [
    `<b>${escapeHTML(params.title)}</b> · <code>${escapeHTML(params.subtitle)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.totalPaise))}</b>  <i>${countLabel}</i>`,
    ``,
    body,
  ].join("\n");
}
