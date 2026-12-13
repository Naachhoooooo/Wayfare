import { groupIousByPerson, iouRemainingPaise } from "../../db/ious";
import { formatINR } from "../../domain/money";
import { PersonalIouRecord } from "../../types/domain";
import { daysSince, escapeHTML, formatDisplayDate, progressBar, swissTable, SwissTableRow } from "../html";
import { pluralize } from "./helpers";

export function renderIouRecordedCard(iou: PersonalIouRecord): string {
  const remaining = iouRemainingPaise(iou);
  const rows: SwissTableRow[] = [
    { label: "Reason", value: iou.note },
    { label: "Method", value: iou.payment_method },
    { label: "Date", value: formatDisplayDate(iou.lent_date) },
    { label: "Status", value: iou.status === "SETTLED" ? "Repaid" : "Open" },
  ];
  if (iou.paid_paise > 0 && iou.status === "OPEN") {
    rows.push(
      "---",
      { label: "Original", value: formatINR(iou.amount_paise) },
      { label: "Repaid", value: formatINR(iou.paid_paise) }
    );
  }

  return [
    `<b>🫴 Money Lent</b> · <code>${escapeHTML(iou.id)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(remaining))}</b>`,
    `<code>${escapeHTML(iou.person_label)}</code> owes you`,
    ``,
    swissTable(rows),
    ``,
    `<i>Use /owed to review receivables or /repaid ${escapeHTML(iou.person_label)} &lt;amt&gt; for partial repayment.</i>`,
  ].join("\n");
}

// Deduplicated Person-First /owed Overview — each person appears ONCE with their net owed total.
export function renderOwedListCard(params: {
  ious: PersonalIouRecord[];
  filterPerson?: string;
  page: number;
  totalPages: number;
}): string {
  const { ious, filterPerson, page, totalPages } = params;
  const titleSuffix = filterPerson ? ` · <code>${escapeHTML(filterPerson)}</code>` : ` · <code>${ious.length} open</code>`;

  if (ious.length === 0) {
    return [
      `<b>💵 Owed to You</b>${titleSuffix}`,
      ``,
      `<b>₹0.00</b>`,
      filterPerson
        ? `<i>No open IOUs found for ${escapeHTML(filterPerson)}.</i>`
        : `<i>All clear — nobody owes you money right now.</i>`,
      ``,
      `<i>Record a loan anytime with /lent Jo 1500 flight tickets.</i>`,
    ].join("\n");
  }

  const totalRemaining = ious.reduce((sum, item) => sum + iouRemainingPaise(item), 0);
  const grouped = groupIousByPerson(ious);

  const personLines = grouped.map((g) => {
    const countSuffix = g.openCount > 1 ? ` <i>(${g.openCount} entries)</i>` : "";
    return `• <b>${escapeHTML(g.personLabel)}</b> — <b>${escapeHTML(formatINR(g.remainingPaise))}</b>${countSuffix}`;
  });

  const body = grouped.length > 10 ? `<blockquote expandable>${personLines.join("\n")}</blockquote>` : personLines.join("\n");
  const pageNote = totalPages > 1 ? `Page ${page} of ${totalPages} · ` : "";

  return [
    `<b>💵 Owed to You</b>${titleSuffix}`,
    ``,
    `<b>${escapeHTML(formatINR(totalRemaining))}</b>  <i>across ${pluralize(grouped.length, "person", "people")}</i>`,
    ``,
    body,
    ``,
    `<i>${pageNote}Tap a person below to inspect, mark repaid, or send a reminder.</i>`,
  ].join("\n");
}

// Person Detail Card opened from /owed overview
export function renderIouPersonCard(params: {
  personLabel: string;
  ious: PersonalIouRecord[];
}): string {
  const { personLabel, ious } = params;
  const totalRemaining = ious.reduce((sum, item) => sum + iouRemainingPaise(item), 0);

  if (ious.length === 1) {
    return renderIndividualIouCard(ious[0]);
  }

  const entryLines = ious.map((item, idx) => {
    const rem = iouRemainingPaise(item);
    const days = daysSince(item.lent_date);
    const age = days === 0 ? "today" : `${days}d ago`;
    const partial =
      item.paid_paise > 0
        ? ` · <i>${escapeHTML(formatINR(item.paid_paise))} repaid</i>`
        : "";
    return `${idx + 1}. <b>${escapeHTML(formatINR(rem))}</b> — ${escapeHTML(item.note)} <i>(${formatDisplayDate(item.lent_date)}, ${age}${partial})</i>`;
  });

  return [
    `<b>💵 Owed by ${escapeHTML(personLabel)}</b> · <code>${ious.length} open</code>`,
    ``,
    `<b>${escapeHTML(formatINR(totalRemaining))}</b>  <i>total outstanding</i>`,
    ``,
    entryLines.join("\n"),
    ``,
    `<i>Tap an entry to inspect individually, or settle all below.</i>`,
  ].join("\n");
}

export function renderIndividualIouCard(iou: PersonalIouRecord): string {
  const remaining = iouRemainingPaise(iou);
  const days = daysSince(iou.lent_date);
  const age = days === 0 ? "Today" : `${days}d open`;
  const rows: SwissTableRow[] = [
    { label: "Reason", value: iou.note },
    { label: "Method", value: iou.payment_method },
    { label: "Lent On", value: `${formatDisplayDate(iou.lent_date)} (${age})` },
    { label: "Status", value: iou.status === "SETTLED" ? "Repaid" : "Open" },
  ];
  if (iou.paid_paise > 0) {
    rows.push(
      "---",
      { label: "Principal", value: formatINR(iou.amount_paise) },
      { label: "Repaid", value: formatINR(iou.paid_paise) }
    );
  }

  const heroLines: string[] = [
    `<b>${escapeHTML(formatINR(remaining))}</b>`,
    `<code>${escapeHTML(iou.person_label)}</code> owes you`,
  ];
  if (iou.paid_paise > 0 && iou.amount_paise > 0) {
    const ratio = iou.paid_paise / iou.amount_paise;
    heroLines.push(`<code>${progressBar(ratio)}</code> <b>${Math.round(ratio * 100)}%</b> repaid`);
  }

  return [
    `<b>💵 IOU</b> · <code>${escapeHTML(iou.id)}</code>`,
    ``,
    ...heroLines,
    ``,
    swissTable(rows),
    ``,
    `<i>Use /repaid ${escapeHTML(iou.id)} &lt;amt&gt; for partial repayment or tap Mark Repaid below.</i>`,
  ].join("\n");
}

export function renderIouClearedCard(params: {
  iou: PersonalIouRecord;
  openRemainingCount: number;
  totalRemainingPaise: number;
}): string {
  const { iou, openRemainingCount, totalRemainingPaise } = params;
  const progressLine =
    openRemainingCount === 0
      ? `All IOUs settled — ₹0.00 outstanding.`
      : `${pluralize(openRemainingCount, "open IOU", "open IOUs")} · ${formatINR(totalRemainingPaise)} remaining.`;

  return [
    `<b>✅ IOU Repaid</b> · <code>${escapeHTML(iou.id)}</code>`,
    ``,
    `<s><b>${escapeHTML(formatINR(iou.amount_paise))}</b> · ${escapeHTML(iou.person_label)}</s>`,
    ``,
    swissTable([
      { label: "Reason", value: iou.note },
      { label: "Method", value: iou.payment_method },
      { label: "Status", value: "Repaid" },
    ]),
    ``,
    `<i>${escapeHTML(progressLine)}</i>`,
  ].join("\n");
}

export function renderIouRepaymentAppliedCard(params: {
  personLabel: string;
  appliedPaise: number;
  remainingForPersonPaise: number;
  settledCount: number;
  iouId?: string;
}): string {
  const ref = params.iouId ? ` · <code>${escapeHTML(params.iouId)}</code>` : "";
  const rows: SwissTableRow[] = [
    { label: "Borrower", value: params.personLabel },
    { label: "Received", value: formatINR(params.appliedPaise) },
    { label: "Remaining", value: formatINR(params.remainingForPersonPaise) },
  ];
  if (params.settledCount > 0) {
    rows.push({ label: "Cleared", value: pluralize(params.settledCount, "IOU", "IOUs") });
  }

  return [
    `<b>📝 Repayment Recorded</b>${ref}`,
    ``,
    `<b>${escapeHTML(formatINR(params.appliedPaise))}</b>  <i>received from ${escapeHTML(params.personLabel)}</i>`,
    ``,
    swissTable(rows),
    ``,
    params.remainingForPersonPaise === 0
      ? `<i>${escapeHTML(params.personLabel)} is all settled up.</i>`
      : `<i>Use /owed ${escapeHTML(params.personLabel)} to review remaining entries.</i>`,
  ].join("\n");
}

export function renderIouRepaymentUndoneCard(params: {
  personLabel: string;
  revertedPaise: number;
  restoredCount: number;
}): string {
  return [
    `<b>Repayment Undone</b>`,
    ``,
    `<b>${escapeHTML(formatINR(params.revertedPaise))}</b>  <i>restored to ${escapeHTML(params.personLabel)}</i>`,
    ``,
    swissTable([
      { label: "Borrower", value: params.personLabel },
      { label: "Entries Restored", value: pluralize(params.restoredCount, "IOU", "IOUs") },
      { label: "Status", value: "Open" },
    ]),
    ``,
    `<i>Use /owed ${escapeHTML(params.personLabel)} to view updated open balances.</i>`,
  ].join("\n");
}
