import { formatINR } from "../../domain/money";
import { EventStats, PoolSummary, Tone } from "../../types/domain";
import {
  daysSince,
  escapeHTML,
  formatISTNow,
  formatYearMonthShort,
  progressBar,
  swissCategoryTable,
  swissTable,
  SwissTableRow,
} from "../html";
import { voiceLine } from "../tones";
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

export function renderToneSettingsCard(activeTone: Tone, notice?: string): string {
  const lines = [
    `<b>Voice Settings</b> · <code>${activeTone}</code>`,
    ``,
    `<i>Applies only to conversational replies, nudges, and confirmations. Financial slips, dashboards, and reports always stay neutral.</i>`,
  ];
  if (notice) lines.push(``, `<i>${notice}</i>`);
  return lines.join("\n");
}

export function renderSplitReminderCard(params: {
  settlementId: string;
  eventTag: string;
  debtorLabel: string;
  creditorLabel: string;
  amountPaise: number;
  createdAt: string;
  tone: Tone;
  isMuted?: boolean;
}): string {
  const days = daysSince(params.createdAt);
  const ageText = days === 0 ? "Today" : `${days} day${days === 1 ? "" : "s"}`;
  const muteSuffix = params.isMuted ? ` · <i>Muted</i>` : "";
  return [
    `<b>Pending Settlement</b> · <code>${escapeHTML(params.eventTag)}</code>${muteSuffix}`,
    `<i>${voiceLine(params.tone, "nudge_header")}</i>`,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b>`,
    `<code>${escapeHTML(params.debtorLabel)}</code> → <code>${escapeHTML(params.creditorLabel)}</code>`,
    ``,
    swissTable([
      { label: "Age", value: ageText },
      { label: "Ref", value: params.settlementId },
    ]),
  ].join("\n");
}

export function renderManualReminderCard(params: {
  title: string;
  amountPaise: number;
}): string {
  const lines = [`<b>Reminder</b>`, ``, escapeHTML(params.title)];
  if (params.amountPaise > 0) {
    lines.push(``, swissTable([{ label: "Amount", value: formatINR(params.amountPaise) }]));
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
    `<code>${progressBar(ratio)}</code>  ${pct}%`,
    ``,
    swissTable([
      { label: "Deposited", value: formatINR(summary.totalDeposited) },
      { label: "Pool Spent", value: formatINR(summary.kittySpent) },
      "---",
      { label: "UPI Pool Left", value: formatINR(summary.upiLeft) },
      { label: "Cash in Hand", value: formatINR(summary.cashLeft) },
    ]),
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
    summaryRows.push({ label: "Monthly Pocket", value: formatINR(params.pocketPaise) });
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
    `<b>Monthly Digest</b> · <code>${escapeHTML(formatYearMonthShort(params.yearMonth))}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(total))}</b>  <i>total burn (${params.txCount} tx)</i>`,
    ``,
    swissTable(summaryRows),
  ];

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
