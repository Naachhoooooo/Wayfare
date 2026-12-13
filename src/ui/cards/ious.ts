import { groupIousByPerson, iouRemainingPaise } from "../../db/ious";
import { formatINR } from "../../domain/money";
import { PersonalIouRecord } from "../../types/domain";
import { escapeHTML, formatDisplayDate, swissTable, SwissTableRow } from "../html";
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
    `<b>IOU Recorded</b> · <code>${escapeHTML(iou.id)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(remaining))}</b>`,
    `<code>${escapeHTML(iou.person_label)}</code> owes you`,
    ``,
    swissTable(rows),
    `<i>Use /owed to view all receivables or /repaid ${escapeHTML(iou.person_label)} &lt;amt&gt; for partial repayment.</i>`,
  ].join("\n");
}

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
      `<b>Owed to You</b>${titleSuffix}`,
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
  const summaryRows: SwissTableRow[] = grouped.slice(0, 12).map((g) => ({
    label: g.openCount > 1 ? `${g.personLabel} (${g.openCount})` : g.personLabel,
    value: formatINR(g.remainingPaise),
  }));

  const lines: string[] = [
    `<b>Owed to You</b>${titleSuffix}`,
    ``,
    `<b>${escapeHTML(formatINR(totalRemaining))}</b>  <i>across ${pluralize(grouped.length, "person", "people")}</i>`,
    ``,
    swissTable(summaryRows),
  ];

  const entryLines = ious.map((item) => {
    const rem = iouRemainingPaise(item);
    const partial = item.paid_paise > 0 ? ` <i>(${escapeHTML(formatINR(item.paid_paise))} repaid)</i>` : "";
    return `• <code>${escapeHTML(item.person_label)}</code> — <b>${escapeHTML(formatINR(rem))}</b> · ${escapeHTML(item.note)}${partial}`;
  });

  if (ious.length > 6) {
    lines.push(`<b>Open Entries</b>`, `<blockquote expandable>${entryLines.join("\n")}</blockquote>`);
  } else {
    lines.push(`<b>Open Entries</b>`, ...entryLines);
  }

  const pageNote = totalPages > 1 ? `Page ${page} of ${totalPages} · ` : "";
  lines.push(``, `<i>${pageNote}Tap an entry below to mark repaid or send a reminder.</i>`);
  return lines.join("\n");
}

export function renderIndividualIouCard(iou: PersonalIouRecord): string {
  const remaining = iouRemainingPaise(iou);
  const rows: SwissTableRow[] = [
    { label: "Reason", value: iou.note },
    { label: "Method", value: iou.payment_method },
    { label: "Date", value: formatDisplayDate(iou.lent_date) },
    { label: "Status", value: iou.status === "SETTLED" ? "Repaid" : "Open" },
  ];
  if (iou.paid_paise > 0) {
    rows.push(
      "---",
      { label: "Principal", value: formatINR(iou.amount_paise) },
      { label: "Repaid", value: formatINR(iou.paid_paise) }
    );
  }

  return [
    `<b>IOU</b> · <code>${escapeHTML(iou.id)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(remaining))}</b>`,
    `<code>${escapeHTML(iou.person_label)}</code> owes you`,
    ``,
    swissTable(rows),
    `<i>Use /repaid ${escapeHTML(iou.id)} &lt;amt&gt; for a partial payment or tap Mark Repaid below.</i>`,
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
    `<b>IOU Repaid</b> · <code>${escapeHTML(iou.id)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(iou.amount_paise))}</b>`,
    `<code>${escapeHTML(iou.person_label)}</code> settled`,
    ``,
    swissTable([
      { label: "Reason", value: iou.note },
      { label: "Method", value: iou.payment_method },
      { label: "Status", value: "Repaid" },
    ]),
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
    `<b>Repayment Recorded</b>${ref}`,
    ``,
    `<b>${escapeHTML(formatINR(params.appliedPaise))}</b>  <i>received from ${escapeHTML(params.personLabel)}</i>`,
    ``,
    swissTable(rows),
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
    `<i>Use /owed ${escapeHTML(params.personLabel)} to view updated open balances.</i>`,
  ].join("\n");
}
