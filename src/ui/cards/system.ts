import { iouRemainingPaise } from "../../db/ious";
import { formatINR } from "../../domain/money";
import {
  EventStats,
  PersonalIouRecord,
  PoolSummary,
  ReminderCadenceHours,
} from "../../types/domain";
import {
  daysSince,
  escapeHTML,
  formatCadenceLabel,
  formatDisplayDate,
  formatISTNow,
  formatYearMonthShort,
  progressBar,
  swissCategoryTable,
  swissTable,
  SwissTableRow,
} from "../html";
import { pluralize, sharePercent } from "./helpers";

export function renderWipeConfirmCard(eventTag: string, stats: EventStats, hard: boolean): string {
  if (hard) {
    const scopeItems = [
      `• ${pluralize(stats.txCount, "Expense Record", "Expense Records")}`,
      `• ${pluralize(stats.depositCount, "Deposit", "Deposits")}`,
      `• ${pluralize(stats.swapCount, "Swap", "Swaps")}`,
      `• ${pluralize(stats.settlementCount, "Settlement", "Settlements")}`,
    ];
    return [
      `<b>Confirm Permanent Purge</b> · <code>${escapeHTML(eventTag)}</code>`,
      ``,
      `What will be permanently removed from the system?`,
      scopeItems.join("\n"),
      ``,
      swissTable([
        { label: "Volume", value: formatINR(stats.txTotalPaise) },
        { label: "Recovery", value: "Impossible" },
      ]),
      ``,
      `<b>This action cannot be undone.</b>`,
      `<i>Expires in 60 Seconds</i>`,
    ].join("\n");
  }

  const archiveItems = [
    `• ${pluralize(stats.txCount, "Expense Record", "Expense Records")}`,
    `• ${pluralize(stats.depositCount, "Deposit", "Deposits")}`,
  ];
  if (stats.swapCount > 0) {
    archiveItems.push(`• ${pluralize(stats.swapCount, "Swap", "Swaps")}`);
  }
  archiveItems.push(`• ${pluralize(stats.settlementCount, "Settlement", "Settlements")}`);

  return [
    `<b>Confirm Archive</b> · <code>${escapeHTML(eventTag)}</code>`,
    ``,
    `What will be hidden from active balances?`,
    archiveItems.join("\n"),
    ``,
    swissTable([
      { label: "Volume", value: formatINR(stats.txTotalPaise) },
      { label: "Recovery", value: "Reversible Anytime" },
    ]),
    ``,
    `Archived records can be restored at any time. Any linked Event Group will also be disconnected.`,
    `<i>Expires in 60 Seconds</i>`,
  ].join("\n");
}

export function renderWipedEventCard(eventTag: string): string {
  return [
    `<b>Event Archived</b> · <code>${escapeHTML(eventTag)}</code>`,
    `<i>Hidden from active ledgers and recoverable anytime.</i>`,
  ].join("\n");
}

export function renderSplitReminderCard(params: {
  settlementId: string;
  eventTag: string;
  debtorLabel: string;
  creditorLabel: string;
  amountPaise: number;
  createdAt: string;
  cadenceHours?: ReminderCadenceHours;
  isMuted?: boolean;
}): string {
  const days = daysSince(params.createdAt);
  const ageText = days === 0 ? "Today" : `${days}d open`;
  const muteSuffix = params.isMuted ? ` · <i>Muted</i>` : "";
  const rows: SwissTableRow[] = [
    { label: "Event", value: params.eventTag },
    { label: "Age", value: ageText },
    { label: "Ref", value: params.settlementId },
  ];
  if (params.cadenceHours && params.cadenceHours > 0) {
    rows.push({ label: "Schedule", value: formatCadenceLabel(params.cadenceHours) });
  }
  return [
    `<b>⏰ Settlement Reminder</b> · <code>${escapeHTML(params.eventTag)}</code>${muteSuffix}`,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b>`,
    `<code>${escapeHTML(params.debtorLabel)}</code> → <code>${escapeHTML(params.creditorLabel)}</code>`,
    ``,
    swissTable(rows),
  ].join("\n");
}

export function renderIouReminderCard(params: {
  iou: PersonalIouRecord;
  cadenceHours?: ReminderCadenceHours;
  isPeriodic?: boolean;
}): string {
  const { iou, cadenceHours, isPeriodic } = params;
  const remaining = iouRemainingPaise(iou);
  const days = daysSince(iou.lent_date);
  const ageText = days === 0 ? "Today" : `${days}d open`;
  const badge = isPeriodic && cadenceHours && cadenceHours > 0
    ? formatCadenceLabel(cadenceHours)
    : "Manual";

  const rows: SwissTableRow[] = [
    { label: "Borrower", value: iou.person_label },
    { label: "Reason", value: iou.note },
    { label: "Lent On", value: `${formatDisplayDate(iou.lent_date)} (${ageText})` },
    { label: "Method", value: iou.payment_method },
    { label: "Schedule", value: badge },
  ];

  const heroLines: string[] = [
    `<b>${escapeHTML(formatINR(remaining))}</b>  <i>owed by ${escapeHTML(iou.person_label)}</i>`,
  ];

  if (iou.paid_paise > 0 && iou.amount_paise > 0) {
    const paidRatio = iou.paid_paise / iou.amount_paise;
    const paidPct = Math.round(paidRatio * 100);
    heroLines.push(
      `<code>${progressBar(paidRatio)}</code> <b>${paidPct}%</b>  <i>${escapeHTML(formatINR(iou.paid_paise))} of ${escapeHTML(formatINR(iou.amount_paise))} repaid</i>`
    );
  }

  return [
    `<b>⏰ Collection Reminder</b> · <code>${escapeHTML(iou.id)}</code>`,
    ``,
    ...heroLines,
    ``,
    swissTable(rows),
  ].join("\n");
}

export function renderManualReminderCard(params: {
  title: string;
  amountPaise: number;
  createdAt?: string;
  cadenceHours?: ReminderCadenceHours;
  isPeriodic?: boolean;
}): string {
  const createdLabel = params.createdAt
    ? (() => {
        const d = daysSince(params.createdAt);
        return d === 0 ? "Today" : `${d}d open`;
      })()
    : "Today";

  const badge =
    params.isPeriodic && params.cadenceHours && params.cadenceHours > 0
      ? formatCadenceLabel(params.cadenceHours)
      : "Manual";

  const rows: SwissTableRow[] = [
    { label: "Task", value: params.title },
    { label: "Age", value: createdLabel },
    { label: "Schedule", value: badge },
  ];

  const lines: string[] = [`<b>⏰ Reminder</b> · <code>${escapeHTML(badge)}</code>`, ``];
  if (params.amountPaise > 0) {
    lines.push(
      `<b>${escapeHTML(formatINR(params.amountPaise))}</b>  <i>${escapeHTML(params.title)}</i>`,
      ``
    );
  } else {
    lines.push(`<b>${escapeHTML(params.title)}</b>`, ``);
  }

  lines.push(swissTable(rows));
  return lines.join("\n");
}

export function renderReminderResolvedCard(params: {
  title: string;
  amountPaise?: number;
  note?: string;
}): string {
  const headline =
    params.amountPaise && params.amountPaise > 0
      ? `<s><b>${escapeHTML(formatINR(params.amountPaise))}</b> · ${escapeHTML(params.title)}</s>`
      : `<s>${escapeHTML(params.title)}</s>`;
  return [
    `<b>Reminder Resolved</b>`,
    ``,
    headline,
    ``,
    `<i>${escapeHTML(params.note ?? `Cleared at ${formatISTNow()}`)}</i>`,
  ].join("\n");
}

export function renderReminderSnoozedCard(params: {
  title: string;
  amountPaise?: number;
  snoozeDays: number;
}): string {
  const headline =
    params.amountPaise && params.amountPaise > 0
      ? `<b>${escapeHTML(formatINR(params.amountPaise))}</b> · ${escapeHTML(params.title)}`
      : `<b>${escapeHTML(params.title)}</b>`;
  return [
    `<b>Reminder Snoozed</b> · <code>${params.snoozeDays}d</code>`,
    ``,
    headline,
    ``,
    `<i>Paused for ${params.snoozeDays} days. It will return automatically if still open.</i>`,
  ].join("\n");
}

export function renderRemindersSettingsCard(params: {
  cadenceHours: ReminderCadenceHours;
  splitNudgesOn: boolean;
  iouRemindersOn: boolean;
  isPinnedInTopic?: boolean;
  notice?: string;
}): string {
  const active = params.cadenceHours > 0 && (params.splitNudgesOn || params.iouRemindersOn);
  const statusLabel = active ? formatCadenceLabel(params.cadenceHours) : "Paused";

  const rows: SwissTableRow[] = [
    { label: "Cadence", value: formatCadenceLabel(params.cadenceHours) },
    { label: "IOU Reminders", value: params.iouRemindersOn ? "ON" : "OFF" },
    { label: "Split Nudges", value: params.splitNudgesOn ? "ON" : "OFF" },
  ];
  if (params.isPinnedInTopic !== undefined) {
    rows.push({ label: "Topic Pin", value: params.isPinnedInTopic ? "Pinned in #Reminders" : "Not Pinned" });
  }

  const lines: string[] = [
    `<b>🔔 Reminder Management</b> · <code>${escapeHTML(statusLabel)}</code>`,
    ``,
    swissTable(rows),
    ``,
    `<i>Periodic reminders check daily at 09:00 UTC and only re-notify open items after your chosen interval.</i>`,
  ];
  if (params.notice) {
    lines.push(``, `<i>${escapeHTML(params.notice)}</i>`);
  }
  return lines.join("\n");
}

export function renderLowKittyAlertCard(summary: PoolSummary): string {
  const ratio = summary.totalDeposited > 0 ? summary.kittySpent / summary.totalDeposited : 1;
  const pct = (ratio * 100).toFixed(0);
  return [
    `<b>Low Pool Alert</b> · <code>${escapeHTML(summary.tag)}</code>`,
    ``,
    `<b>${pct}% Pool Used</b>`,
    `<code>${progressBar(ratio)}</code> <b>${pct}%</b>`,
    ``,
    swissTable([
      { label: "Deposited", value: formatINR(summary.totalDeposited) },
      { label: "Pool Spent", value: formatINR(summary.kittySpent) },
      "---",
      { label: "UPI Pool Left", value: formatINR(summary.upiLeft) },
      { label: "Cash in Hand", value: formatINR(summary.cashLeft) },
    ]),
    ``,
    `<i>Top up with /deposit &lt;member&gt; &lt;amount&gt; inside ${escapeHTML(summary.tag)}.</i>`,
  ].join("\n");
}

export function renderMonthlyDigestCard(params: {
  yearMonth: string;
  pocketPaise: number;
  personalPaise: number;
  eventSharePaise: number;
  txCount: number;
  categories: { category: string; total_paise: number; tx_count: number }[];
  aiAudit: string;
}): string {
  const total = params.personalPaise + params.eventSharePaise;
  const summaryRows: SwissTableRow[] = [];
  if (params.pocketPaise > 0) {
    summaryRows.push({ label: "Monthly Balance", value: formatINR(params.pocketPaise) });
  }
  summaryRows.push(
    { label: "Personal Spend", value: formatINR(params.personalPaise) },
    { label: "Event Shares", value: formatINR(params.eventSharePaise) },
    "---",
    { label: "Total Burn", value: formatINR(total) }
  );
  if (params.pocketPaise > 0) {
    const saved = params.pocketPaise - total;
    const savedPct = ((saved / params.pocketPaise) * 100).toFixed(1);
    summaryRows.push({ label: `Net Saved (${savedPct}%)`, value: formatINR(saved) });
  }

  const lines: string[] = [
    `<b>📅 Monthly Digest</b> · <code>${escapeHTML(formatYearMonthShort(params.yearMonth))}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(total))}</b>  <i>total burn (${params.txCount} tx)</i>`,
  ];

  if (params.pocketPaise > 0) {
    const ratio = total / params.pocketPaise;
    lines.push(`<code>${progressBar(ratio)}</code> <b>${Math.round(ratio * 100)}%</b>`);
  }

  lines.push(``, swissTable(summaryRows));

  if (params.categories.length > 0) {
    const catTable = swissCategoryTable(
      params.categories.slice(0, 5).map((c) => ({
        category: c.category,
        pct: sharePercent(c.total_paise, total),
        amount: formatINR(c.total_paise),
      }))
    );
    lines.push(``, `<b>Top Categories</b>`, catTable);
  }

  lines.push(``, `<b>Audit Note</b>`, `<i>${escapeHTML(params.aiAudit)}</i>`);
  return lines.join("\n");
}

export function renderAuditLine(action: string, actorLabel: string, details: string): string {
  return `<code>${escapeHTML(formatISTNow())}</code> · <code>${escapeHTML(action)}</code> · <code>${escapeHTML(actorLabel)}</code> ${escapeHTML(details)}`;
}
