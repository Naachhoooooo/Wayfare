import { ParsedLedgerItem } from "../../domain/ledger-parser";
import { formatINR } from "../../domain/money";
import {
  LedgerEntryFilter,
  LedgerEntryKind,
  PersonalTrackerRecord,
  TrackerEntryRecord,
  TrackerHistoryPage,
  TrackerOverviewItem,
  TrackerSummary,
} from "../../types/domain";
import {
  escapeHTML,
  formatDisplayDate,
  formatINRCompact,
  formatTelegramUpdatedTime,
  progressBar,
  swissTable,
  SwissTableRow,
  truncateLabel,
} from "../html";
import { pluralize } from "./helpers";

function ledgerTitle(tracker: Pick<PersonalTrackerRecord, "name" | "tag">): string {
  const name = tracker.name?.trim();
  if (name) return name;
  return tracker.tag.replace(/^#+/, "") || "Ledger";
}

function formatSignedINR(paise: number): string {
  if (paise > 0) return `+${formatINR(paise)}`;
  if (paise < 0) return `-${formatINR(Math.abs(paise))}`;
  return formatINR(0);
}

function formatEntryBadge(entry: Pick<TrackerEntryRecord, "kind" | "ledger_status">): string {
  if (entry.kind === "DEPOSIT" || entry.ledger_status === "DEPOSIT") return "Deposit";
  if (entry.kind === "NOTE" || entry.ledger_status === "NOTE") return "Note";
  if (entry.ledger_status === "CLEARED") return "Cleared";
  return "Pending";
}

function formatEntryTimelineLine(e: TrackerEntryRecord, includeId = false): string {
  const datePart = `<code>${escapeHTML(formatDisplayDate(e.expense_date))}</code>`;
  const descPart = escapeHTML(truncateLabel(e.description, includeId ? 18 : 22));
  const idPart = includeId ? ` · <code>${escapeHTML(e.id)}</code>` : "";
  const rcpt = e.has_receipt ? " · Receipt" : "";

  if (e.kind === "DEPOSIT" || e.ledger_status === "DEPOSIT") {
    return `• ${datePart} · <b>+${escapeHTML(formatINR(e.amount_paise))}</b> · ${descPart} <i>[Deposit]</i>${idPart}`;
  }
  if (e.kind === "NOTE" || e.ledger_status === "NOTE") {
    return `• ${datePart} · ${descPart} <i>[Note]</i>${idPart}`;
  }
  const badge = formatEntryBadge(e);
  return `• ${datePart} · ${descPart} · <b>${escapeHTML(formatINR(e.amount_paise))}</b> <i>[${badge}${rcpt}]</i>${idPart}`;
}

export function renderTrackersOverviewCard(
  trackers: TrackerOverviewItem[],
  archivedCount = 0
): string {
  if (trackers.length === 0) {
    const lines = [
      `<b>📒 Ledgers</b> · <code>0 active</code>`,
      ``,
      `Keep standalone running ledgers for cases, advocates, doctors, or projects — with expenses, Pending/Cleared tracking, deposits, and dated notes.`,
      ``,
      `<b>Start One</b>`,
      `• Tap <b>+ New Ledger</b> below (e.g. <code>Ajay Advocate</code> or <code>Home 200000</code>)`,
      `• Or run <code>/ledger new Ajay Advocate</code>`,
      `• Every ledger is <b>Standalone by default</b> — link it to Monthly Balance anytime with 1 tap.`,
    ];
    if (archivedCount > 0) {
      lines.push(
        ``,
        `<i>${pluralize(archivedCount, "archived ledger", "archived ledgers")} preserved — tap Archived below to view or restore.</i>`
      );
    }
    return lines.join("\n");
  }

  const grandTotal = trackers.reduce((sum, t) => sum + t.total_paise, 0);
  const rows = trackers.slice(0, 12).map((t) => {
    const title = ledgerTitle(t);
    const countPart = pluralize(t.entry_count, "entry", "entries");
    const lastPart = t.last_entry_date ? ` · ${formatDisplayDate(t.last_entry_date)}` : "";
    const budgetPart =
      t.target_budget_paise > 0 ? ` / ${formatINRCompact(t.target_budget_paise)}` : "";
    const depPaise = t.deposited_paise ?? 0;
    const depPart = depPaise > 0 ? ` · +${formatINRCompact(depPaise)} dep` : "";
    const linkPart = t.include_in_monthly === 1 ? " · Linked" : "";
    return `• <b>${escapeHTML(title)}</b> — <b>${escapeHTML(formatINR(t.total_paise))}</b>${escapeHTML(budgetPart)} <i>(${countPart}${escapeHTML(depPart)}${escapeHTML(linkPart)}${lastPart})</i>`;
  });

  const lines = [
    `<b>📒 Ledgers</b> · <code>${trackers.length} active</code>`,
    ``,
    `<b>${escapeHTML(formatINR(grandTotal))}</b>  <i>total expenses across active ledgers</i>`,
    ``,
    ...rows,
    ``,
    `<i>Tap any ledger for Pending/Cleared totals, deposits, individual entries, paste import, or Monthly Balance linking.</i>`,
  ];
  if (archivedCount > 0) {
    lines.push(
      `<i>${pluralize(archivedCount, "archived ledger", "archived ledgers")} available under Archived.</i>`
    );
  }
  return lines.join("\n");
}

export function renderTrackerDashboardCard(summary: TrackerSummary): string {
  const { tracker, totalPaise, thisMonthPaise, entryCount, firstDate, lastDate, recentEntries } =
    summary;
  const title = ledgerTitle(tracker);
  const clearedPaise = summary.clearedPaise ?? 0;
  const clearedCount = summary.clearedCount ?? 0;
  const pendingPaise = summary.pendingPaise ?? totalPaise;
  const pendingCount = summary.pendingCount ?? (totalPaise > 0 && clearedCount === 0 ? entryCount : 0);
  const depositedPaise = summary.depositedPaise ?? 0;
  const depositCount = summary.depositCount ?? 0;
  const noteCount = summary.noteCount ?? 0;
  const netBalancePaise = summary.netBalancePaise ?? depositedPaise - totalPaise;
  const pendingVsDepositPaise = summary.pendingVsDepositPaise ?? depositedPaise - pendingPaise;
  const hasBudget = tracker.target_budget_paise > 0;
  const ratio = hasBudget ? totalPaise / tracker.target_budget_paise : 0;
  const pctInt = hasBudget ? Math.round(ratio * 100) : 0;

  // Line 1 optimized for Telegram Pinned Message bar (~36 chars)
  const headerLines: string[] = hasBudget
    ? [
        `<code>${progressBar(ratio)}</code> <b>${pctInt}%</b> · ${escapeHTML(title)} · ${escapeHTML(formatINRCompact(totalPaise))}/${escapeHTML(formatINRCompact(tracker.target_budget_paise))}`,
        `<b>📒 Running Ledger</b> · <code>${tracker.include_in_monthly === 1 ? "Linked to Monthly" : "Standalone"}</code>`,
      ]
    : [
        `<b>📒 ${escapeHTML(title)}</b> · ${escapeHTML(formatINRCompact(totalPaise))} · ${pluralize(entryCount, "entry", "entries")}`,
        `<b>Running Ledger</b> · <code>${tracker.include_in_monthly === 1 ? "Linked to Monthly" : "Standalone"}</code>`,
      ];

  let heroLine: string;
  if (depositedPaise > 0) {
    heroLine =
      netBalancePaise >= 0
        ? `<b>${escapeHTML(formatINR(netBalancePaise))}</b>  <i>balance left (${escapeHTML(formatINR(depositedPaise))} deposited · ${escapeHTML(formatINR(totalPaise))} spent)</i>`
        : `<b>-${escapeHTML(formatINR(Math.abs(netBalancePaise)))}</b>  <i>net deficit (${escapeHTML(formatINR(totalPaise))} spent · ${escapeHTML(formatINR(depositedPaise))} deposited)</i>`;
  } else if (hasBudget) {
    heroLine = `<b>${escapeHTML(formatINR(totalPaise))}</b>  <i>of ${escapeHTML(formatINR(tracker.target_budget_paise))} budget</i>`;
  } else {
    heroLine = `<b>${escapeHTML(formatINR(totalPaise))}</b>  <i>total expenses</i>`;
  }

  const spanText =
    firstDate && lastDate
      ? firstDate === lastDate
        ? formatDisplayDate(firstDate)
        : `${formatDisplayDate(firstDate)} – ${formatDisplayDate(lastDate)}`
      : "No entries yet";

  const rows: SwissTableRow[] = [{ label: "Total Expenses", value: formatINR(totalPaise) }];

  if (clearedCount > 0 || pendingCount > 0) {
    rows.push(
      { label: `Cleared (${clearedCount})`, value: formatINR(clearedPaise) },
      { label: `Pending (${pendingCount})`, value: formatINR(pendingPaise) }
    );
  }

  if (depositedPaise > 0) {
    rows.push(
      { label: `Deposited (${depositCount})`, value: `+${formatINR(depositedPaise)}` },
      "---",
      {
        label: netBalancePaise >= 0 ? "Net Balance" : "Net Deficit",
        value: formatSignedINR(netBalancePaise),
      }
    );
    if (clearedPaise > 0 && pendingPaise > 0) {
      rows.push({
        label: "Pending vs Dep",
        value:
          pendingVsDepositPaise >= 0
            ? `+${formatINR(pendingVsDepositPaise)} left`
            : `${formatINR(Math.abs(pendingVsDepositPaise))} short`,
      });
    }
  }

  rows.push(
    "---",
    {
      label: "Entries",
      value:
        noteCount > 0
          ? `${entryCount} (${pluralize(noteCount, "note", "notes")})`
          : String(entryCount),
    },
    { label: "This Month", value: formatINR(thisMonthPaise) },
    { label: "Span", value: spanText },
    {
      label: "Monthly Balance",
      value: tracker.include_in_monthly === 1 ? "Connected" : "Standalone",
    }
  );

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
    const entryLines = preview.map((e) => formatEntryTimelineLine(e, false));
    const moreHint =
      entryCount > preview.length
        ? `\n<i>Showing latest ${preview.length} of ${entryCount} — tap Entries to filter or toggle Pending/Cleared.</i>`
        : `\n<i>Tap Entries to inspect any item or toggle Pending / Cleared.</i>`;
    lines.push(``, `<b>Recent Entries</b>`, entryLines.join("\n") + moreHint);
  } else {
    lines.push(
      ``,
      `<i>Tap + Expense, + Deposit, or + Note/Paste to record individual items or paste a full multi-line list.</i>`
    );
  }

  lines.push(``, `<i>Updated ${formatTelegramUpdatedTime()}</i>`);
  return lines.join("\n");
}

export function renderTrackerCreatedCard(params: {
  tracker: PersonalTrackerRecord;
  hasSoloTopic: boolean;
}): string {
  const { tracker, hasSoloTopic } = params;
  const title = ledgerTitle(tracker);
  const rows: SwissTableRow[] = [
    { label: "Ledger", value: title },
    { label: "Mode", value: hasSoloTopic ? "Solo Topic + /ledger" : "Standalone Ledger" },
    {
      label: "Monthly Balance",
      value: tracker.include_in_monthly === 1 ? "Connected" : "Standalone (Not Linked)",
    },
    {
      label: "Budget",
      value: tracker.target_budget_paise > 0 ? formatINR(tracker.target_budget_paise) : "Not set",
    },
  ];

  return [
    `<b>📒 Ledger Ready</b> · <code>${escapeHTML(title)}</code>`,
    ``,
    swissTable(rows),
    ``,
    `<i>Use + Expense, + Deposit, or + Note/Paste below — or type <code>/ledger ${escapeHTML(title)} 4500 Clerk Fee on 19 Oct 2025</code>.</i>`,
  ].join("\n");
}

function filterDisplayLabel(filter: LedgerEntryFilter): string {
  switch (filter) {
    case "PENDING":
      return "Pending";
    case "CLEARED":
      return "Cleared";
    case "DEPOSIT":
      return "Deposits";
    default:
      return "All Entries";
  }
}

export function renderTrackerHistoryCard(history: TrackerHistoryPage): string {
  const { tracker, entries, totalCount, totalPaise, page, totalPages } = history;
  const title = ledgerTitle(tracker);
  const filter: LedgerEntryFilter = history.filter ?? "ALL";
  const depositedPaise = history.depositedPaise ?? 0;

  if (totalCount === 0) {
    const emptyMsg =
      filter === "ALL"
        ? `No entries recorded in ${escapeHTML(title)} yet.`
        : `No ${filterDisplayLabel(filter).toLowerCase()} entries in ${escapeHTML(title)}.`;
    return [
      `<b>📜 Entries</b> · <code>${escapeHTML(title)}</code> · <code>${filterDisplayLabel(filter)}</code>`,
      ``,
      `<i>${emptyMsg}</i>`,
      `<i>Switch filter tabs below or go back to add an expense, deposit, or note.</i>`,
    ].join("\n");
  }

  const lines = entries.map((e) => formatEntryTimelineLine(e, true));
  const summaryAmount =
    filter === "DEPOSIT"
      ? `+${formatINR(depositedPaise)}`
      : filter === "ALL" && depositedPaise > 0
        ? `${formatINR(totalPaise)} exp · +${formatINR(depositedPaise)} dep`
        : formatINR(totalPaise);

  return [
    `<b>📜 Entries</b> · <code>${escapeHTML(title)}</code> · <code>${filterDisplayLabel(filter)}</code>`,
    `<b>${escapeHTML(summaryAmount)}</b>  <i>${pluralize(totalCount, "entry", "entries")} · Page ${page} of ${totalPages}</i>`,
    ``,
    ...lines,
    ``,
    `<i>Tap any entry below to view details, toggle Pending/Cleared, or delete.</i>`,
  ].join("\n");
}

export function renderTrackerEntryDetailCard(params: {
  tracker: PersonalTrackerRecord;
  entry: TrackerEntryRecord;
  notice?: string;
}): string {
  const { tracker, entry, notice } = params;
  const title = ledgerTitle(tracker);
  const isDeposit = entry.kind === "DEPOSIT" || entry.ledger_status === "DEPOSIT";
  const isNote = entry.kind === "NOTE" || entry.ledger_status === "NOTE";
  const typeLabel = isDeposit
    ? "Deposit"
    : isNote
      ? "Milestone Note"
      : entry.ledger_status === "CLEARED"
        ? "Expense · Cleared"
        : "Expense · Pending";

  const amountLabel = isDeposit
    ? `+${formatINR(entry.amount_paise)}`
    : isNote
      ? "₹0.00 (Note)"
      : formatINR(entry.amount_paise);

  const rows: SwissTableRow[] = [
    { label: "Ledger", value: title },
    { label: "Type / Status", value: typeLabel },
    { label: "Amount", value: amountLabel },
    { label: "Date", value: formatDisplayDate(entry.expense_date) },
    { label: "Description", value: entry.description },
  ];
  if (!isNote) {
    rows.push({ label: "Method", value: entry.payment_method });
  }
  if (!isDeposit && !isNote) {
    rows.push({ label: "Category", value: entry.category });
  }
  if (entry.has_receipt) {
    rows.push({ label: "Receipt", value: "Attached" });
  }
  rows.push({ label: "Entry ID", value: entry.id });

  const lines = [
    `<b>🧾 Ledger Entry</b> · <code>${escapeHTML(title)}</code>`,
    ``,
    swissTable(rows),
  ];
  if (notice) {
    lines.push(``, `<i>${escapeHTML(notice)}</i>`);
  }
  return lines.join("\n");
}

export function renderLedgerEntryPromptCard(params: {
  tracker: PersonalTrackerRecord;
  mode: LedgerEntryKind;
  errorHint?: string;
}): string {
  const { tracker, mode, errorHint } = params;
  const title = ledgerTitle(tracker);

  let heading: string;
  let examples: string[];
  if (mode === "DEPOSIT") {
    heading = `<b>➕ Add Deposit</b> · <code>${escapeHTML(title)}</code>`;
    examples = [
      `Send a deposit amount &amp; note (optional custom date):`,
      `• <code>50,000 Deposited by Mom on 11 Nov 2026</code>`,
      `• <code>25000 Advance from Dad</code>`,
      `• Or paste multiple lines to import a full ledger note at once.`,
    ];
  } else if (mode === "NOTE") {
    heading = `<b>📝 Add Note or Paste List</b> · <code>${escapeHTML(title)}</code>`;
    examples = [
      `Send a dated milestone note or paste a multi-line list:`,
      `• <code>16 Sept 2025 Kochi Train</code>`,
      `• Or paste your entire note (expenses, <code>Clear ...</code> items, deposits &amp; dated notes) — you will review totals before saving.`,
    ];
  } else {
    heading = `<b>➕ Add Expense</b> · <code>${escapeHTML(title)}</code>`;
    examples = [
      `Send an expense (prefix <code>Clear</code> if already cleared, add optional date):`,
      `• <code>4,500 Clerk Fee on 19 Oct 2025</code>`,
      `• <code>Clear 25,000 Clerk Fee</code>`,
      `• Or paste multiple lines to import an entire list at once.`,
    ];
  }

  const lines = [heading, ``, ...examples];
  if (errorHint) {
    lines.push(``, `<i>${escapeHTML(errorHint)}</i>`);
  }
  return lines.join("\n");
}

export function renderLedgerImportPreviewCard(params: {
  tracker: PersonalTrackerRecord;
  items: ParsedLedgerItem[];
  skippedLines: string[];
}): string {
  const { tracker, items, skippedLines } = params;
  const title = ledgerTitle(tracker);

  let clearedPaise = 0;
  let clearedCount = 0;
  let pendingPaise = 0;
  let pendingCount = 0;
  let depositedPaise = 0;
  let depositCount = 0;
  let noteCount = 0;

  for (const item of items) {
    if (item.kind === "DEPOSIT") {
      depositedPaise += item.amountPaise;
      depositCount++;
    } else if (item.kind === "NOTE") {
      noteCount++;
    } else if (item.status === "CLEARED") {
      clearedPaise += item.amountPaise;
      clearedCount++;
    } else {
      pendingPaise += item.amountPaise;
      pendingCount++;
    }
  }

  const totalExpensePaise = clearedPaise + pendingPaise;
  const netPaise = depositedPaise - totalExpensePaise;

  const summaryRows: SwissTableRow[] = [
    { label: "Items Found", value: String(items.length) },
    { label: "Total Expenses", value: formatINR(totalExpensePaise) },
  ];
  if (clearedCount > 0) {
    summaryRows.push({ label: `Cleared (${clearedCount})`, value: formatINR(clearedPaise) });
  }
  if (pendingCount > 0) {
    summaryRows.push({ label: `Pending (${pendingCount})`, value: formatINR(pendingPaise) });
  }
  if (depositCount > 0) {
    summaryRows.push(
      { label: `Deposits (${depositCount})`, value: `+${formatINR(depositedPaise)}` },
      { label: "Batch Net", value: formatSignedINR(netPaise) }
    );
  }
  if (noteCount > 0) {
    summaryRows.push({ label: "Notes", value: String(noteCount) });
  }

  const previewLines = items.slice(0, 12).map((item) => {
    const datePart = `<code>${escapeHTML(formatDisplayDate(item.entryDate))}</code>`;
    const descPart = escapeHTML(truncateLabel(item.description, 22));
    if (item.kind === "DEPOSIT") {
      return `• ${datePart} · <b>+${escapeHTML(formatINR(item.amountPaise))}</b> · ${descPart} <i>[Deposit]</i>`;
    }
    if (item.kind === "NOTE") {
      return `• ${datePart} · ${descPart} <i>[Note]</i>`;
    }
    const statusLabel = item.status === "CLEARED" ? "Cleared" : "Pending";
    return `• ${datePart} · ${descPart} · <b>${escapeHTML(formatINR(item.amountPaise))}</b> <i>[${statusLabel}]</i>`;
  });

  const lines = [
    `<b>📥 Review Ledger Import</b> · <code>${escapeHTML(title)}</code>`,
    ``,
    swissTable(summaryRows),
    ``,
    `<b>Preview</b>`,
    ...previewLines,
  ];
  if (items.length > 12) {
    lines.push(`<i>…and ${items.length - 12} more items.</i>`);
  }
  if (skippedLines.length > 0) {
    lines.push(
      ``,
      `<i>Skipped ${pluralize(skippedLines.length, "header/non-entry line", "header/non-entry lines")} (${escapeHTML(truncateLabel(skippedLines[0], 32))}).</i>`
    );
  }
  lines.push(``, `<i>Tap Confirm Import to save all items (1-tap Undo available in #Audit Log).</i>`);
  return lines.join("\n");
}

export function renderTrackerBudgetCard(summary: TrackerSummary, notice?: string): string {
  const { tracker, totalPaise, entryCount } = summary;
  const title = ledgerTitle(tracker);
  const hasBudget = tracker.target_budget_paise > 0;
  const ratio = hasBudget ? totalPaise / tracker.target_budget_paise : 0;
  const pctInt = hasBudget ? Math.round(ratio * 100) : 0;

  const rows: SwissTableRow[] = [
    { label: "Total Expenses", value: formatINR(totalPaise) },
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

  const lines: string[] = [`<b>💸 Ledger Budget</b> · <code>${escapeHTML(title)}</code>`];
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
  const title = ledgerTitle(tracker);
  return [
    `<b>🗄️ Archive Ledger?</b> · <code>${escapeHTML(title)}</code>`,
    ``,
    swissTable([
      { label: "Total Expenses", value: formatINR(totalPaise) },
      { label: "Entries", value: String(entryCount) },
      { label: "Recovery", value: "Reversible Anytime" },
    ]),
    ``,
    `<i>Archiving hides ${escapeHTML(title)} from active ledgers and routing pickers without deleting any records. Restore anytime from Archived Ledgers.</i>`,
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
    return `• <b>${escapeHTML(ledgerTitle(t))}</b> — <b>${escapeHTML(formatINR(t.total_paise))}</b> <i>(${countPart})</i>`;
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
  const title = ledgerTitle(tracker);
  const spanText =
    firstDate && lastDate
      ? firstDate === lastDate
        ? formatDisplayDate(firstDate)
        : `${formatDisplayDate(firstDate)} – ${formatDisplayDate(lastDate)}`
      : "No entries";

  return [
    `<b>🗄️ Archived Ledger</b> · <code>${escapeHTML(title)}</code>`,
    ``,
    swissTable([
      { label: "Status", value: "Archived" },
      { label: "Total Expenses", value: formatINR(totalPaise) },
      { label: "Entries", value: String(entryCount) },
      { label: "History Span", value: spanText },
    ]),
    ``,
    `<i>Restore to bring ${escapeHTML(title)} back to active ledgers and routing buttons.</i>`,
  ].join("\n");
}

export function renderLedgerCreatePromptCard(errorHint?: string): string {
  const lines = [
    `<b>📒 New Running Ledger</b>`,
    ``,
    `Send the ledger name (multi-word supported, optional budget at the end):`,
    `• <code>Ajay Advocate</code>`,
    `• <code>Doctor</code>`,
    `• <code>Home Renovation 200000</code>`,
    ``,
    `<i>Starts standalone (not linked to Monthly Balance). You can connect it anytime in 1 tap.</i>`,
  ];
  if (errorHint) {
    lines.push(``, `<i>${escapeHTML(errorHint)}</i>`);
  }
  return lines.join("\n");
}

export function renderTrackerManageCard(summary: TrackerSummary): string {
  const { tracker, totalPaise, entryCount } = summary;
  const title = ledgerTitle(tracker);
  return [
    `<b>📒 Manage Ledger</b> · <code>${escapeHTML(title)}</code>`,
    ``,
    swissTable([
      { label: "Total Expenses", value: formatINR(totalPaise) },
      { label: "Entries", value: String(entryCount) },
      {
        label: "Monthly Balance",
        value: tracker.include_in_monthly === 1 ? "Connected" : "Standalone",
      },
      { label: "Solo Topic", value: tracker.thread_id ? "Linked" : "None" },
    ]),
    ``,
    `• <b>Archive:</b> Hides ledger; keeps all entries linked &amp; reversible.`,
    `• <b>Soft Detach:</b> Moves all expense entries back to Personal, unlinks topic &amp; archives ledger.`,
    `• <b>Delete:</b> Permanently removes ledger (choose whether to keep or archive entries).`,
  ].join("\n");
}

export function renderTrackerDetachConfirmCard(summary: TrackerSummary): string {
  const { tracker, totalPaise, entryCount } = summary;
  const title = ledgerTitle(tracker);
  return [
    `<b>📒 Soft Detach Ledger?</b> · <code>${escapeHTML(title)}</code>`,
    ``,
    swissTable([
      { label: "Entries Kept", value: `${entryCount} (as Personal)` },
      { label: "Total Preserved", value: formatINR(totalPaise) },
      { label: "Recovery", value: "Undo in Audit Log" },
    ]),
    ``,
    `<i>All ${entryCount} entries stay safely in your Personal spend history with no loss of data. ${escapeHTML(title)} will be unlinked from any solo topic and archived.</i>`,
  ].join("\n");
}

export function renderTrackerDeleteConfirmCard(summary: TrackerSummary): string {
  const { tracker, totalPaise, entryCount } = summary;
  const title = ledgerTitle(tracker);
  return [
    `<b>📒 Delete Ledger Permanently?</b> · <code>${escapeHTML(title)}</code>`,
    ``,
    swissTable([
      { label: "Total Expenses", value: formatINR(totalPaise) },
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
  const title = ledgerTitle(tracker);
  const current =
    tracker.target_budget_paise > 0 ? formatINR(tracker.target_budget_paise) : "Not set";
  const lines = [
    `<b>💸 Custom Budget</b> · <code>${escapeHTML(title)}</code>`,
    ``,
    swissTable([
      { label: "Current Budget", value: current },
      { label: "Total Expenses", value: formatINR(totalPaise) },
    ]),
    ``,
    `Send a new budget amount (e.g. <code>35000</code>, <code>+5000</code>, <code>-2000</code>, or <code>0</code> to clear).`,
  ];
  if (errorHint) {
    lines.push(``, `<i>${escapeHTML(errorHint)}</i>`);
  }
  return lines.join("\n");
}
