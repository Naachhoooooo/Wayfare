import { formatINR } from "../../domain/money";
import { BalanceCreditRecord, EventRecord } from "../../types/domain";
import {
  escapeHTML,
  formatINRCompact,
  formatTelegramUpdatedTime,
  formatYearMonthLong,
  formatYearMonthShort,
  progressBar,
  swissCategoryTable,
  swissTable,
  SwissTableRow,
} from "../html";
import { sharePercent } from "./helpers";

export function renderMonthlyDashboardCard(params: {
  yearMonth: string;
  pocketPaise: number;
  spendCapPaise: number;
  personalPaise: number;
  personalCount: number;
  alreadyPaidPaise?: number;
  alreadyPaidCount?: number;
  tripSharePaise: number;
  activeTripsCount: number;
  daysLeft: number;
  topCategories: { category: string; spent_paise: number; cap_paise: number | null }[];
  owedToYouPaise?: number;
  owedOpenCount?: number;
  topupsPaise?: number;
  topupsCount?: number;
}): string {
  const {
    yearMonth,
    pocketPaise,
    spendCapPaise,
    personalPaise,
    personalCount,
    alreadyPaidPaise = 0,
    alreadyPaidCount = 0,
    tripSharePaise,
    activeTripsCount,
    daysLeft,
    topCategories,
    owedToYouPaise = 0,
    owedOpenCount = 0,
    topupsPaise = 0,
    topupsCount = 0,
  } = params;

  const totalSpent = personalPaise + tripSharePaise;
  const balanceDeductedSpent = Math.max(0, totalSpent - alreadyPaidPaise);
  const effectiveBudget = spendCapPaise > 0 ? spendCapPaise : pocketPaise;
  const overBudget = effectiveBudget > 0 && balanceDeductedSpent > effectiveBudget;
  const headerSuffix = overBudget ? ` · <b>Over Budget</b>` : ``;
  const ratio = effectiveBudget > 0 ? totalSpent / effectiveBudget : 0;
  const pctInt = effectiveBudget > 0 ? Math.round(ratio * 100) : 0;

  // Line 1 is optimized for Telegram's single-line Pinned Message preview bar (~36 chars):
  // Shows the thick solid-block progress bar + % + compact figure directly in the pin banner!
  const headerLines: string[] = [];
  if (effectiveBudget > 0) {
    const compactSpent = escapeHTML(formatINRCompact(totalSpent));
    const compactBudget = escapeHTML(formatINRCompact(effectiveBudget));
    headerLines.push(
      `<code>${progressBar(ratio)}</code> <b>${pctInt}%</b> · ${compactSpent}/${compactBudget}`,
      `<b>🖥️ Live Dashboard</b> · <code>${escapeHTML(formatYearMonthLong(yearMonth))}</code>${headerSuffix}`
    );
  } else {
    headerLines.push(
      `<b>🖥️ Live Dashboard</b> · <code>${escapeHTML(formatYearMonthLong(yearMonth))}</code>`
    );
  }

  const heroLine = overBudget
    ? `<b>${escapeHTML(formatINR(totalSpent))}</b>  <i>+${escapeHTML(formatINR(balanceDeductedSpent - effectiveBudget))} over budget</i>`
    : effectiveBudget > 0
      ? `<b>${escapeHTML(formatINR(totalSpent))}</b>  <i>of ${escapeHTML(formatINR(effectiveBudget))}</i>`
      : `<b>${escapeHTML(formatINR(totalSpent))}</b>  <i>total spent</i>`;

  const ledgerRows: SwissTableRow[] = [
    { label: `Personal (${personalCount} tx)`, value: formatINR(personalPaise) },
    { label: `Event Shares (${activeTripsCount})`, value: formatINR(tripSharePaise) },
  ];

  if (alreadyPaidPaise > 0) {
    ledgerRows.push({
      label: alreadyPaidCount > 0 ? `Already Paid (${alreadyPaidCount})` : "Already Paid",
      value: `${formatINR(alreadyPaidPaise)} (skip)`,
    });
  }

  if (pocketPaise > 0 && spendCapPaise > 0) {
    ledgerRows.push("---");
    ledgerRows.push({ label: "Monthly Balance", value: formatINR(pocketPaise) });
    if (topupsPaise > 0) {
      ledgerRows.push({
        label: topupsCount > 0 ? `Pocket Money (${topupsCount})` : "Pocket Money",
        value: `+${formatINR(topupsPaise)}`,
      });
    }
    if (pocketPaise > spendCapPaise) {
      ledgerRows.push({ label: "Target Save", value: formatINR(pocketPaise - spendCapPaise) });
    }
  } else if (topupsPaise > 0) {
    ledgerRows.push("---", {
      label: topupsCount > 0 ? `Pocket Money (${topupsCount})` : "Pocket Money",
      value: `+${formatINR(topupsPaise)}`,
    });
  }

  if (overBudget && pocketPaise > 0) {
    const pocketRem = pocketPaise - balanceDeductedSpent;
    const safeDaily = Math.max(0, Math.floor(pocketRem / Math.max(1, daysLeft)));
    ledgerRows.push(
      "---",
      { label: "Balance Left", value: formatINR(pocketRem) },
      { label: "Safe Daily", value: `${formatINR(safeDaily)}/d` }
    );
  } else if (effectiveBudget > 0) {
    const rem = Math.max(0, effectiveBudget - balanceDeductedSpent);
    const safeDaily = Math.floor(rem / Math.max(1, daysLeft));
    ledgerRows.push(
      "---",
      {
        label: spendCapPaise > 0 ? "Budget Left" : "Balance Left",
        value: formatINR(rem),
      },
      { label: "Safe Daily", value: `${formatINR(safeDaily)}/d` }
    );
  } else {
    ledgerRows.push("---", { label: "Monthly Balance", value: "Not set" });
  }

  if (owedToYouPaise > 0) {
    ledgerRows.push({
      label: owedOpenCount > 0 ? `Owed to You (${owedOpenCount})` : "Owed to You",
      value: formatINR(owedToYouPaise),
    });
  }

  const lines: string[] = [
    ...headerLines,
    ``,
    heroLine,
    ``,
    swissTable(ledgerRows),
  ];

  if (topCategories.length > 0) {
    const top4 = topCategories.slice(0, 4);
    const catTable = swissCategoryTable(
      top4.map((c) => ({
        category: c.category,
        pct: sharePercent(c.spent_paise, totalSpent),
        amount: formatINR(c.spent_paise),
      }))
    );
    lines.push(``, `<b>Top Categories</b>`, catTable);

    const budgeted = top4.filter((c) => c.cap_paise && c.cap_paise > 0);
    if (budgeted.length > 0) {
      const capNotes = budgeted.map((c) => {
        const capPct = Math.round((c.spent_paise / (c.cap_paise as number)) * 100);
        return `${escapeHTML(c.category)} ${capPct}% of ${escapeHTML(formatINR(c.cap_paise as number))}`;
      });
      lines.push(`<i>Budgets: ${capNotes.join(" · ")}</i>`);
    }
  }

  const pocketHint = effectiveBudget === 0 ? ` · Set /balances` : "";
  lines.push(
    ``,
    `<i>${daysLeft}d left · ${activeTripsCount} active event${activeTripsCount === 1 ? "" : "s"} · Updated ${formatTelegramUpdatedTime()}${pocketHint}</i>`
  );
  return lines.join("\n");
}

export function renderActiveEventsCard(events: EventRecord[]): string {
  if (events.length === 0) {
    return [
      `<b>🎉 Active Events</b> · <code>0</code>`,
      ``,
      `<i>No active events yet. Create any #Topic in your Supergroup to start one.</i>`,
    ].join("\n");
  }

  const rows: SwissTableRow[] = events.slice(0, 10).map((e) => ({
    label: e.tag,
    value: e.target_budget_paise > 0 ? formatINR(e.target_budget_paise) : "No budget",
  }));

  return [
    `<b>🎉 Active Events</b> · <code>${events.length}</code>`,
    ``,
    swissTable(rows),
    ``,
    `<i>Select an event below to open its live pool, members, and settlements.</i>`,
  ].join("\n");
}

export function renderBalanceAddedCard(params: {
  credit: BalanceCreditRecord;
  pocketPaise: number;
  remainingPaise: number;
}): string {
  const { credit, pocketPaise, remainingPaise } = params;
  return [
    `<b>💰 Pocket Money Added</b> · <code>${escapeHTML(credit.id)}</code>`,
    ``,
    `<b>+${escapeHTML(formatINR(credit.amount_paise))}</b>  <i>${escapeHTML(credit.note)}</i>`,
    ``,
    swissTable([
      { label: "Method", value: credit.payment_method },
      { label: "Date", value: credit.credit_date },
      "---",
      { label: "Monthly Balance", value: formatINR(pocketPaise) },
      { label: "Remaining", value: formatINR(remainingPaise) },
    ]),
    ``,
    `<i>Pinned dashboard updated.</i>`,
  ].join("\n");
}

export function renderBudgetUpdatedCard(params: {
  yearMonth: string;
  pocketPaise: number;
  spendCapPaise: number;
  categoryUpdate?: { category: string; capPaise: number };
  deltaNote?: string;
}): string {
  const rows: SwissTableRow[] = [
    { label: "Monthly Balance", value: formatINR(params.pocketPaise) },
    { label: "Spend Budget", value: formatINR(params.spendCapPaise) },
  ];
  if (params.categoryUpdate) {
    rows.push("---", {
      label: `${params.categoryUpdate.category} Budget`,
      value: formatINR(params.categoryUpdate.capPaise),
    });
  }
  const lines: string[] = [
    `<b>💸 Budget Updated</b> · <code>${escapeHTML(formatYearMonthShort(params.yearMonth))}</code>`,
  ];
  if (params.deltaNote) {
    lines.push(`<i>${escapeHTML(params.deltaNote)}</i>`);
  }
  lines.push(``, swissTable(rows), ``, `<i>Pinned dashboard updated.</i>`);
  return lines.join("\n");
}

export function renderBudgetThresholdAlertCard(params: {
  category: string;
  spentPaise: number;
  capPaise: number;
  daysLeft: number;
}): string {
  const ratio = params.spentPaise / Math.max(1, params.capPaise);
  const pct = (ratio * 100).toFixed(1);
  const rem = params.capPaise - params.spentPaise;

  return [
    `<b>💸 Budget Notice</b> · <code>${escapeHTML(params.category)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.spentPaise))}</b>  <i>of ${escapeHTML(formatINR(params.capPaise))} budget</i>`,
    `<code>${progressBar(ratio)}</code>  <b>${pct}%</b>`,
    ``,
    swissTable([
      rem >= 0
        ? { label: "Remaining", value: formatINR(rem) }
        : { label: "Over Budget", value: `+${formatINR(Math.abs(rem))}` },
      { label: "Month Left", value: `${params.daysLeft}d` },
    ]),
  ].join("\n");
}
