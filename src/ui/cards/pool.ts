import { formatINR } from "../../domain/money";
import { KittyMethod, PoolSummary } from "../../types/domain";
import { escapeHTML, formatINRCompact, formatTelegramUpdatedTime, progressBar, swissTable } from "../html";
import { pluralize } from "./helpers";

export function renderDepositCard(params: {
  depId: string;
  eventTag: string;
  depositorLabel: string;
  custodianName: string;
  paymentMethod: KittyMethod;
  amountPaise: number;
  upiLeft: number;
  cashLeft: number;
}): string {
  const totalLeft = params.upiLeft + params.cashLeft;
  return [
    `<b>💳 Pool Deposit</b> · <code>${escapeHTML(params.depId)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b>  <i>${params.paymentMethod} from ${escapeHTML(params.depositorLabel)}</i>`,
    ``,
    swissTable([
      { label: "Event", value: params.eventTag },
      { label: "Event Manager", value: params.custodianName },
      "---",
      { label: "UPI Pool Left", value: formatINR(params.upiLeft) },
      { label: "Cash in Hand", value: formatINR(params.cashLeft) },
      { label: "Total Pool Left", value: formatINR(totalLeft) },
    ]),
  ].join("\n");
}

export function renderKittySwapCard(params: {
  swapId: string;
  eventTag: string;
  fromMethod: KittyMethod;
  toMethod: KittyMethod;
  amountPaise: number;
  upiLeft: number;
  cashLeft: number;
}): string {
  const totalLeft = params.upiLeft + params.cashLeft;
  return [
    `<b>🌡️ Pool Swap</b> · <code>${escapeHTML(params.swapId)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b>  <i>${params.fromMethod} → ${params.toMethod} (${escapeHTML(params.eventTag)})</i>`,
    ``,
    swissTable([
      { label: "UPI Pool Left", value: formatINR(params.upiLeft) },
      { label: "Cash in Hand", value: formatINR(params.cashLeft) },
      "---",
      { label: "Total Pool Left", value: formatINR(totalLeft) },
    ]),
  ].join("\n");
}

export function renderExpenseShortfallCard(params: {
  txId: string;
  method: KittyMethod;
  txAmountPaise: number;
  availableBeforePaise: number;
  shortfallPaise: number;
}): string {
  const bucketLabel = params.method === "CASH" ? "Cash in Hand" : "UPI Pool";
  return [
    `<b>Pool Shortfall</b> · <code>${bucketLabel}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.shortfallPaise))}</b>  <i>shortfall on ${escapeHTML(params.txId)}</i>`,
    ``,
    swissTable([
      { label: "Expense", value: formatINR(params.txAmountPaise) },
      { label: bucketLabel, value: formatINR(Math.max(0, params.availableBeforePaise)) },
      "---",
      { label: "Shortfall", value: formatINR(params.shortfallPaise) },
    ]),
    ``,
    `<i>How was the extra ${escapeHTML(formatINR(params.shortfallPaise))} covered?</i>`,
  ].join("\n");
}

export function renderSwapShortfallCard(params: {
  fromMethod: KittyMethod;
  toMethod: KittyMethod;
  amountPaise: number;
  deficitPaise: number;
}): string {
  const bucketLabel = params.fromMethod === "CASH" ? "Cash in Hand" : "UPI Pool";
  return [
    `<b>Pool Deficit</b> · <code>${bucketLabel}</code>`,
    ``,
    `<b>-${escapeHTML(formatINR(params.deficitPaise))}</b>  <i>after ${params.fromMethod} → ${params.toMethod} swap</i>`,
    ``,
    swissTable([
      { label: "Swap Amount", value: formatINR(params.amountPaise) },
      { label: `${bucketLabel} Deficit`, value: `-${formatINR(params.deficitPaise)}` },
    ]),
    ``,
    `<i>Did an event member contribute money that isn't logged yet?</i>`,
  ].join("\n");
}

export function renderCapConfirmCard(eventTag: string, currentCap: number, newCap: number): string {
  const delta = newCap - currentCap;
  const sign = delta >= 0 ? "+" : "";
  return [
    `<b>Confirm Budget Change</b> · <code>${escapeHTML(eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Current Budget", value: formatINR(currentCap) },
      { label: "Adjustment", value: `${sign}${formatINR(delta)}` },
      "---",
      { label: "New Budget", value: formatINR(newCap) },
    ]),
    ``,
    `<i>Expires in 60 Seconds</i>`,
  ].join("\n");
}

export function renderCapAppliedCard(params: {
  adjId: string;
  eventTag: string;
  deltaPaise: number;
  prevCap: number;
  newCap: number;
}): string {
  const sign = params.deltaPaise >= 0 ? "+" : "";
  return [
    `<b>Event Budget Updated</b> · <code>${escapeHTML(params.adjId)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.newCap))}</b>  <i>${sign}${escapeHTML(formatINR(params.deltaPaise))} (${escapeHTML(params.eventTag)})</i>`,
    ``,
    swissTable([
      { label: "Previous", value: formatINR(params.prevCap) },
      { label: "Current", value: formatINR(params.newCap) },
    ]),
  ].join("\n");
}

export function renderTopicOnboardingCard(params: {
  tag: string;
  custodianName: string;
  memberNames: string[];
  targetBudgetPaise: number;
}): string {
  const budgetText = params.targetBudgetPaise > 0 ? formatINR(params.targetBudgetPaise) : "Not set";
  return [
    `<b>🎉 ${escapeHTML(params.tag)}</b> · Event Active`,
    ``,
    swissTable([
      { label: "Mode", value: "Shared Event" },
      { label: "Event Manager", value: params.custodianName },
      { label: "Event Members", value: String(params.memberNames.length) },
      { label: "Target Budget", value: budgetText },
    ]),
    ``,
    `<i>Tracking solo ongoing expenses (e.g. Doctor or Advocate)? Tap 📒 Switch to Long-Term Ledger below.</i>`,
  ].join("\n");
}

export function renderPoolStatusCard(summary: PoolSummary): string {
  const budgetRatio = summary.targetBudget > 0 ? summary.totalSpent / summary.targetBudget : 0;
  const poolRatio = summary.totalDeposited > 0 ? summary.kittySpent / summary.totalDeposited : 0;
  const budgetPctInt = summary.targetBudget > 0 ? Math.round(budgetRatio * 100) : 0;
  const poolPct = summary.totalDeposited > 0 ? `${(poolRatio * 100).toFixed(1)}%` : "0.0%";

  // Line 1 Pinned Message Preview HUD (shows solid progress bar cleanly inside Telegram's pin bar)
  const headerLines: string[] = [];
  if (summary.targetBudget > 0) {
    headerLines.push(
      `<code>${progressBar(budgetRatio)}</code> <b>${budgetPctInt}%</b> · ${escapeHTML(summary.tag)} · ${escapeHTML(formatINRCompact(summary.totalSpent))}/${escapeHTML(formatINRCompact(summary.targetBudget))}`,
      `<b>🌡️ Event Pool</b> · <code>${escapeHTML(summary.tag)}</code>`
    );
  } else if (summary.totalDeposited > 0) {
    headerLines.push(
      `<code>${progressBar(poolRatio)}</code> <b>${Math.round(poolRatio * 100)}%</b> · ${escapeHTML(summary.tag)} Pool`,
      `<b>🌡️ Event Pool</b> · <code>${escapeHTML(summary.tag)}</code>`
    );
  } else {
    headerLines.push(`<b>🌡️ Event Pool</b> · <code>${escapeHTML(summary.tag)}</code>`);
  }

  const spendLine =
    summary.targetBudget > 0
      ? `<b>${escapeHTML(formatINR(summary.totalSpent))}</b>  <i>of ${escapeHTML(formatINR(summary.targetBudget))} budget</i>`
      : `<b>${escapeHTML(formatINR(summary.totalSpent))}</b>  <i>total spent</i>`;

  const poolTable = swissTable([
    { label: "Pool Collected", value: formatINR(summary.totalDeposited) },
    { label: "Pool Spent", value: formatINR(summary.kittySpent) },
    "---",
    { label: "UPI Pool Left", value: formatINR(summary.upiLeft) },
    { label: "Cash in Hand", value: formatINR(summary.cashLeft) },
    { label: "Total Pool Left", value: formatINR(summary.remainingLiquidity) },
  ]);

  const lines = [
    ...headerLines,
    `<i>Event Manager: ${escapeHTML(summary.custodianName)} · ${pluralize(summary.memberNames.length, "Event Member", "Event Members")}</i>`,
    ``,
    spendLine,
    ``,
    poolTable,
  ];

  if (summary.totalDeposited > 0) {
    lines.push(``, `Pool Used: <code>${progressBar(poolRatio)}</code> <b>${poolPct}</b>`);
  }

  lines.push(``, `<i>Updated ${formatTelegramUpdatedTime()}</i>`);
  return lines.join("\n");
}
