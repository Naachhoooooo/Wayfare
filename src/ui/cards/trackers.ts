import { formatINR } from "../../domain/money";
import {
  PersonalTrackerRecord,
  TrackerHistoryPage,
  TrackerOverviewItem,
  TrackerSummary,
} from "../../types/domain";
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
  trackers: TrackerOverviewItem[],
  archivedCount = 0
): string {
  if (trackers.length === 0) {
    const lines = [
      `<b>📒 Ledger Management</b> · <code>0 active</code>`,
      ``,
      `Track ongoing multi-month personal expenses separately from group events — like <code>Doctor</code>, <code>Advocate</code>, or <code>Home</code>.`,
      ``,
      `<b>Start One</b>`,
      `• Tap <b>+ New Ledger</b> below to create one in seconds`,
      `• Or run <code>/ledger new Doctor</code> · <code>/ledger new Advocate 50000</code>`,
      `• Or create a <code>#Topic</code> in your Supergroup and tap <b>Switch to Long-Term Ledger</b>.`,
    ];
    if (archivedCount > 0) {
      lines.push(``, `<i>${pluralize(archivedCount, "archived ledger", "archived ledgers")} preserved — tap Archived below to view or restore.</i>`);
    }
    return lines.join("\n");
  }

  const grandTotal = trackers.reduce((sum, t) => sum + t.total_paise, 0);
  const rows = trackers.slice(0, 12).map((t) => {
    const countPart = pluralize(t.entry_count, "entry", "entries");
    const lastPart = t.last_entry_date ? ` · ${formatDisplayDate(t.last_entry_date)}` : "";
    const budgetPart =
      t.target_budget_paise > 0
        ? ` / ${formatINRCompact(t.target_budget_paise)}`
        : "";
    return `• <b>${escapeHTML(t.tag)}</b> — <b>${escapeHTML(formatINR(t.total_paise))}</b>${escapeHTML(budgetPart)} <i>(${countPart}${lastPart})</i>`;
  });

  const lines = [
    `<b>📒 Ledger Management</b> · <code>${trackers.length} active</code>`,
    ``,
    `<b>${escapeHTML(formatINR(grandTotal))}</b>  <i>cumulative lifetime total</i>`,
    ``,
    ...rows,
    ``,
    `<i>Tap any ledger to view history, set budget, export CSV, detach, archive, or delete.</i>`,
  ];
  if (archivedCount > 0) {
    lines.push(`<i>${pluralize(archivedCount, "archived ledger", "archived ledgers")} available under Archived.</i>`);
  }
  return lines.join("\n");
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
    rows.push(
      "---",
      rem >= 0
        ? { label: "Budget Left", value: formatINR(rem) }
        : { label: "Over Budget", value: `+${formatINR(Math.abs(rem))}` }
    );
  }

  const lines: string[] = [...headerLines, ``, heroLine, ``, swissTable(rows)];

  if (recentEntries.length > 0) {
    const preview = recentEntries.slice(0, 6);
    const entryLines = preview.map((e) => {
      const rcpt = e.has_receipt ? " · Receipt" : "";
      return `• <code>${escapeHTML(formatDisplayDate(e.expense_date))}</code> · ${escapeHTML(truncateLabel(e.description, 22))} · <b>${escapeHTML(formatINR(e.amount_paise))}</b> <i>(${escapeHTML(e.payment_method)}${rcpt})</i>`;
    });
    const moreHint =
      entryCount > preview.length
        ? `\n<i>Showing latest ${preview.length} of ${entryCount} — tap History for all entries.</i>`
        : "";
    lines.push(``, `<b>Recent History</b>`, entryLines.join("\n") + moreHint);
  } else {
    lines.push(``, `<i>Log anytime with + Add Entry, send an amount (500), or route any saved slip here via Ledger.</i>`);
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
    `<i>Log with + Add Entry, <code>/ledger ${escapeHTML(tracker.name)} 1500 consultation</code>, or route any slip via Ledger.</i>`,
  ].join("\n");
}

export function renderTrackerHistoryCard(history: TrackerHistoryPage): string {
  const { tracker, entries, totalCount, totalPaise, page, totalPages } = history;

  if (totalCount === 0) {
    return [
      `<b>📜 History</b> · <code>${escapeHTML(tracker.tag)}</code>`,
      ``,
      `<i>No entries recorded in ${escapeHTML(tracker.tag)} yet.</i>`,
      `<i>Tap + Add Entry from the ledger card, or route an existing expense slip using Ledger.</i>`,
    ].join("\n");
  }

  const lines = entries.map((e) => {
    const rcpt = e.has_receipt ? " · Receipt" : "";
    return `• <code>${escapeHTML(formatDisplayDate(e.expense_date))}</code> · ${escapeHTML(truncateLabel(e.description, 20))} · <b>${escapeHTML(formatINR(e.amount_paise))}</b> <i>(${escapeHTML(e.payment_method)}${rcpt})</i> · <code>${escapeHTML(e.id)}</code>`;
  });

  return [
    `<b>📜 History</b> · <code>${escapeHTML(tracker.tag)}</code>`,
    `<b>${escapeHTML(formatINR(totalPaise))}</b>  <i>${pluralize(totalCount, "entry", "entries")} · Page ${page} of ${totalPages}</i>`,
    ``,
    ...lines,
  ].join("\n");
}

export function renderTrackerBudgetCard(summary: TrackerSummary, notice?: string): string {
  const { tracker, totalPaise, entryCount } = summary;
  const hasBudget = tracker.target_budget_paise > 0;
  const ratio = hasBudget ? totalPaise / tracker.target_budget_paise : 0;
  const pctInt = hasBudget ? Math.round(ratio * 100) : 0;

  const rows: SwissTableRow[] = [
    { label: "Lifetime Spent", value: formatINR(totalPaise) },
    { label: "Entries", value: String(entryCount) },
    {
      label: "Target Budget",
      value: hasBudget ? formatINR(tracker.target_budget_paise) : "Not set",
    },
  ];
  if (hasBudget) {
    const rem = tracker.target_budget_paise - totalPaise;
    rows.push(
      rem >= 0
        ? { label: "Budget Left", value: formatINR(rem) }
        : { label: "Over Budget", value: `+${formatINR(Math.abs(rem))}` }
    );
  }

  const lines: string[] = [
    `<b>💸 Ledger Budget</b> · <code>${escapeHTML(tracker.tag)}</code>`,
  ];
  if (hasBudget) {
    lines.push(`<code>${progressBar(ratio)}</code> <b>${pctInt}%</b>`);
  }
  lines.push(
    ``,
    swissTable(rows),
    ``,
    `<i>Choose a quick preset below, tap Custom Amount, or remove the budget cap.</i>`
  );
  if (notice) {
    lines.push(``, `<i>${escapeHTML(notice)}</i>`);
  }
  return lines.join("\n");
}

export function renderTrackerArchiveConfirmCard(summary: TrackerSummary): string {
  const { tracker, totalPaise, entryCount } = summary;
  return [
    `<b>🗄️ Archive Ledger?</b> · <code>${escapeHTML(tracker.tag)}</code>`,
    ``,
    swissTable([
      { label: "Lifetime Total", value: formatINR(totalPaise) },
      { label: "Entries", value: String(entryCount) },
      { label: "Recovery", value: "Reversible Anytime" },
    ]),
    ``,
    `<i>Archiving hides ${escapeHTML(tracker.tag)} from active ledgers and routing pickers without deleting any records. Restore anytime from Archived Ledgers.</i>`,
  ].join("\n");
}

export function renderArchivedTrackersCard(archived: TrackerOverviewItem[]): string {
  if (archived.length === 0) {
    return [
      `<b>🗄️ Archived Ledgers</b> · <code>0 archived</code>`,
      ``,
      `<i>No archived ledgers right now.</i>`,
    ].join("\n");
  }

  const rows = archived.slice(0, 12).map((t) => {
    const countPart = pluralize(t.entry_count, "entry", "entries");
    return `• <b>${escapeHTML(t.tag)}</b> — <b>${escapeHTML(formatINR(t.total_paise))}</b> <i>(${countPart})</i>`;
  });

  return [
    `<b>🗄️ Archived Ledgers</b> · <code>${archived.length} archived</code>`,
    ``,
    ...rows,
    ``,
    `<i>Tap any archived ledger below to restore it or export its lifetime CSV.</i>`,
  ].join("\n");
}

export function renderArchivedTrackerDetailCard(summary: TrackerSummary): string {
  const { tracker, totalPaise, entryCount, firstDate, lastDate } = summary;
  const spanText =
    firstDate && lastDate
      ? firstDate === lastDate
        ? formatDisplayDate(firstDate)
        : `${formatDisplayDate(firstDate)} – ${formatDisplayDate(lastDate)}`
      : "No entries";

  return [
    `<b>🗄️ Archived Ledger</b> · <code>${escapeHTML(tracker.tag)}</code>`,
    ``,
    swissTable([
      { label: "Status", value: "Archived" },
      { label: "Lifetime Total", value: formatINR(totalPaise) },
      { label: "Entries", value: String(entryCount) },
      { label: "History Span", value: spanText },
    ]),
    ``,
    `<i>Restore to bring ${escapeHTML(tracker.tag)} back to active ledgers and routing buttons.</i>`,
  ].join("\n");
}

export function renderLedgerCreatePromptCard(errorHint?: string): string {
  const lines = [
    `<b>📒 New Long-Term Ledger</b>`,
    ``,
    `Send the ledger name (with optional budget):`,
    `• <code>Doctor</code>`,
    `• <code>Advocate 50000</code>`,
    `• <code>Car Maintenance 25000</code>`,
  ];
  if (errorHint) {
    lines.push(``, `<i>${escapeHTML(errorHint)}</i>`);
  }
  return lines.join("\n");
}

export function renderTrackerManageCard(summary: TrackerSummary): string {
  const { tracker, totalPaise, entryCount } = summary;
  return [
    `<b>📒 Manage Ledger</b> · <code>${escapeHTML(tracker.tag)}</code>`,
    ``,
    swissTable([
      { label: "Lifetime Total", value: formatINR(totalPaise) },
      { label: "Entries", value: String(entryCount) },
      { label: "Solo Topic", value: tracker.thread_id ? "Linked" : "None" },
    ]),
    ``,
    `• <b>Archive:</b> Hides ledger; keeps all entries linked &amp; reversible.`,
    `• <b>Soft Detach:</b> Moves all entries back to Personal, unlinks topic &amp; archives ledger.`,
    `• <b>Delete:</b> Permanently removes ledger (choose whether to keep or archive entries).`,
  ].join("\n");
}

export function renderTrackerDetachConfirmCard(summary: TrackerSummary): string {
  const { tracker, totalPaise, entryCount } = summary;
  return [
    `<b>📒 Soft Detach Ledger?</b> · <code>${escapeHTML(tracker.tag)}</code>`,
    ``,
    swissTable([
      { label: "Entries Kept", value: `${entryCount} (as Personal)` },
      { label: "Total Preserved", value: formatINR(totalPaise) },
      { label: "Recovery", value: "Undo in Audit Log" },
    ]),
    ``,
    `<i>All ${entryCount} entries stay safely in your Personal spend history with no loss of data. ${escapeHTML(tracker.tag)} will be unlinked from any solo topic and archived.</i>`,
  ].join("\n");
}

export function renderTrackerDeleteConfirmCard(summary: TrackerSummary): string {
  const { tracker, totalPaise, entryCount } = summary;
  return [
    `<b>📒 Delete Ledger Permanently?</b> · <code>${escapeHTML(tracker.tag)}</code>`,
    ``,
    swissTable([
      { label: "Lifetime Total", value: formatINR(totalPaise) },
      { label: "Entries", value: String(entryCount) },
      { label: "Action", value: "Permanent Removal" },
    ]),
    ``,
    `Choose how to handle the ${pluralize(entryCount, "linked entry", "linked entries")}:`,
    `• <b>Detach Entries &amp; Delete Ledger:</b> Keeps all entries as normal Personal expenses.`,
    `• <b>Delete Ledger &amp; Entries:</b> Removes the ledger and archives all its entries.`,
  ].join("\n");
}

export function renderTrackerDetachedCard(params: {
  tag: string;
  detachedCount: number;
  detachedTotalPaise: number;
}): string {
  return [
    `<b>📒 Ledger Soft-Detached</b> · <code>${escapeHTML(params.tag)}</code>`,
    ``,
    swissTable([
      { label: "Moved to Personal", value: pluralize(params.detachedCount, "entry", "entries") },
      { label: "Total Preserved", value: formatINR(params.detachedTotalPaise) },
      { label: "Status", value: "Archived & Unlinked" },
    ]),
    ``,
    `<i>Need to reverse this? Tap Undo on the entry in #Audit Log.</i>`,
  ].join("\n");
}

export function renderTrackerDeletedCard(params: {
  tag: string;
  mode: "KEEP_ENTRIES" | "DELETE_ENTRIES";
  affectedCount: number;
  affectedTotalPaise: number;
}): string {
  const entriesStatus =
    params.mode === "KEEP_ENTRIES"
      ? `${params.affectedCount} kept as Personal`
      : `${params.affectedCount} archived`;
  return [
    `<b>📒 Ledger Deleted</b> · <code>${escapeHTML(params.tag)}</code>`,
    ``,
    swissTable([
      { label: "Entries", value: entriesStatus },
      { label: "Total", value: formatINR(params.affectedTotalPaise) },
      { label: "Ledger", value: "Permanently Removed" },
    ]),
  ].join("\n");
}

export function renderLedgerBudgetPromptCard(
  tracker: PersonalTrackerRecord,
  totalPaise: number,
  errorHint?: string
): string {
  const current =
    tracker.target_budget_paise > 0 ? formatINR(tracker.target_budget_paise) : "Not set";
  const lines = [
    `<b>💸 Custom Budget</b> · <code>${escapeHTML(tracker.tag)}</code>`,
    ``,
    swissTable([
      { label: "Current Budget", value: current },
      { label: "Lifetime Spent", value: formatINR(totalPaise) },
    ]),
    ``,
    `Send a new budget amount (e.g. <code>35000</code>, <code>+5000</code>, <code>-2000</code>, or <code>0</code> to clear).`,
  ];
  if (errorHint) {
    lines.push(``, `<i>${escapeHTML(errorHint)}</i>`);
  }
  return lines.join("\n");
}
