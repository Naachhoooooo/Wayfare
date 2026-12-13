import { formatINR } from "../../domain/money";
import { PersonalTrackerRecord, TrackerSummary } from "../../types/domain";
import {
  escapeHTML,
  formatDisplayDate,
  formatINRCompact,
  formatISTTimeOnly,
  progressBar,
  swissTable,
  SwissTableRow,
  truncateLabel,
} from "../html";
import { pluralize } from "./helpers";

export function renderTrackersOverviewCard(
  trackers: (PersonalTrackerRecord & {
    total_paise: number;
    entry_count: number;
    last_entry_date: string | null;
  })[]
): string {
  if (trackers.length === 0) {
    return [
      `<b>📒 Long-Term Ledgers</b> · <code>0 active</code>`,
      ``,
      `Track ongoing multi-month personal expenses separately from group events — like <code>Doctor</code>, <code>Advocate</code>, or <code>Home</code>.`,
      ``,
      `<b>Start One</b>`,
      `• <code>/ledger new Doctor</code> — Create a long-term ledger`,
      `• <code>/ledger new Advocate 50000</code> — With optional budget`,
      `• Or create a <code>#Topic</code> in your Supergroup and tap <b>📒 Switch to Long-Term Ledger</b>.`,
    ].join("\n");
  }

  const grandTotal = trackers.reduce((sum, t) => sum + t.total_paise, 0);
  const rows = trackers.slice(0, 12).map((t) => {
    const countPart = pluralize(t.entry_count, "entry", "entries");
    const lastPart = t.last_entry_date ? ` · ${formatDisplayDate(t.last_entry_date)}` : "";
    return `• <b>${escapeHTML(t.tag)}</b> — <b>${escapeHTML(formatINR(t.total_paise))}</b> <i>(${countPart}${lastPart})</i>`;
  });

  return [
    `<b>📒 Long-Term Ledgers</b> · <code>${trackers.length} active</code>`,
    ``,
    `<b>${escapeHTML(formatINR(grandTotal))}</b>  <i>cumulative lifetime total</i>`,
    ``,
    ...rows,
    ``,
    `<i>Tap any ledger below to inspect history, add an entry, or export CSV.</i>`,
  ].join("\n");
}

export function renderTrackerDashboardCard(summary: TrackerSummary): string {
  const { tracker, totalPaise, thisMonthPaise, entryCount, firstDate, lastDate, recentEntries } = summary;
  const hasBudget = tracker.target_budget_paise > 0;
  const ratio = hasBudget ? totalPaise / tracker.target_budget_paise : 0;
  const pctInt = hasBudget ? Math.round(ratio * 100) : 0;

  // Line 1 optimized for Telegram Pinned Message bar (~36 chars)
  const headerLines: string[] = hasBudget
    ? [
        `<code>${progressBar(ratio)}</code> <b>${pctInt}%</b> · ${escapeHTML(tracker.tag)} · ${escapeHTML(formatINRCompact(totalPaise))}/${escapeHTML(formatINRCompact(tracker.target_budget_paise))}`,
        `<b>📒 Long-Term Ledger</b> · <code>${escapeHTML(tracker.tag)}</code>`,
      ]
    : [
        `<b>📒 ${escapeHTML(tracker.tag)}</b> · ${escapeHTML(formatINRCompact(totalPaise))} · ${pluralize(entryCount, "entry", "entries")}`,
        `<b>Long-Term Ledger</b> · <code>Lifetime History</code>`,
      ];

  const heroLine = hasBudget
    ? `<b>${escapeHTML(formatINR(totalPaise))}</b>  <i>of ${escapeHTML(formatINR(tracker.target_budget_paise))} budget</i>`
    : `<b>${escapeHTML(formatINR(totalPaise))}</b>  <i>all-time spend</i>`;

  const spanText =
    firstDate && lastDate
      ? firstDate === lastDate
        ? formatDisplayDate(firstDate)
        : `${formatDisplayDate(firstDate)} – ${formatDisplayDate(lastDate)}`
      : "No entries yet";

  const rows: SwissTableRow[] = [
    { label: "Entries", value: String(entryCount) },
    { label: "This Month", value: formatINR(thisMonthPaise) },
    { label: "History Span", value: spanText },
    {
      label: "Monthly Ledger",
      value: tracker.include_in_monthly === 1 ? "Included" : "Tracked Separately",
    },
  ];
  if (hasBudget) {
    const rem = tracker.target_budget_paise - totalPaise;
    rows.push("---", rem >= 0
      ? { label: "Budget Left", value: formatINR(rem) }
      : { label: "Over Budget", value: `+${formatINR(Math.abs(rem))}` }
    );
  }

  const lines: string[] = [...headerLines, ``, heroLine, ``, swissTable(rows)];

  if (recentEntries.length > 0) {
    const entryLines = recentEntries.map((e) => {
      const rcpt = e.has_receipt ? " · Receipt" : "";
      return `• <code>${escapeHTML(formatDisplayDate(e.expense_date))}</code> · ${escapeHTML(truncateLabel(e.description, 22))} · <b>${escapeHTML(formatINR(e.amount_paise))}</b> <i>(${escapeHTML(e.payment_method)}${rcpt})</i>`;
    });
    lines.push(
      ``,
      `<b>Recent History</b>`,
      recentEntries.length > 6
        ? `<blockquote expandable>${entryLines.join("\n")}</blockquote>`
        : entryLines.join("\n")
    );
  } else {
    lines.push(``, `<i>Log anytime with ➕ Add Entry, send an amount (500), or type "1500 consultation".</i>`);
  }

  lines.push(``, `<i>Updated ${escapeHTML(formatISTTimeOnly())}</i>`);
  return lines.join("\n");
}

export function renderTrackerCreatedCard(params: {
  tracker: PersonalTrackerRecord;
  hasSoloTopic: boolean;
}): string {
  const { tracker, hasSoloTopic } = params;
  const rows: SwissTableRow[] = [
    { label: "Ledger", value: tracker.tag },
    { label: "Mode", value: hasSoloTopic ? "Solo Topic + /ledger" : "Personal Folder (/ledger)" },
    {
      label: "Budget",
      value: tracker.target_budget_paise > 0 ? formatINR(tracker.target_budget_paise) : "Not set",
    },
    {
      label: "Monthly Ledger",
      value: tracker.include_in_monthly === 1 ? "Included" : "Tracked Separately",
    },
  ];

  return [
    `<b>📒 Long-Term Ledger Ready</b> · <code>${escapeHTML(tracker.tag)}</code>`,
    ``,
    swissTable(rows),
    ``,
    `<i>Log with ➕ Add Entry, <code>/ledger ${escapeHTML(tracker.name)} 1500 consultation</code>, or directly inside its topic.</i>`,
  ].join("\n");
}
