import { formatINR } from "../../domain/money";
import { KittyMethod, PoolSummary, Tone } from "../../types/domain";
import { escapeHTML, formatISTTimeOnly, progressBar, swissTable } from "../html";
import { voiceLine } from "../tones";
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
    `<b>Pool Deposit</b> · <code>${escapeHTML(params.depId)}</code>`,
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
    `<b>Pool Swap</b> · <code>${escapeHTML(params.swapId)}</code>`,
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
  tone: Tone;
}): string {
  const budgetText = params.targetBudgetPaise > 0 ? formatINR(params.targetBudgetPaise) : "Not set";
  return [
    `<b>${escapeHTML(params.tag)}</b> · Event Active`,
    `<i>${voiceLine(params.tone, "topic_created")}</i>`,
    ``,
    swissTable([
      { label: "Event Manager", value: params.custodianName },
      { label: "Event Members", value: String(params.memberNames.length) },
      { label: "Target Budget", value: budgetText },
    ]),
    `<i>Add members: /member add Jo, Viz · Log: 1200 dinner · 600 snacks pool</i>`,
  ].join("\n");
}

export function renderPoolStatusCard(summary: PoolSummary): string {
  const budgetRatio = summary.targetBudget > 0 ? summary.totalSpent / summary.targetBudget : 0;
  const poolRatio = summary.totalDeposited > 0 ? summary.kittySpent / summary.totalDeposited : 0;
  const budgetPct = summary.targetBudget > 0 ? `${(budgetRatio * 100).toFixed(1)}%` : "0.0%";
  const poolPct = summary.totalDeposited > 0 ? `${(poolRatio * 100).toFixed(1)}%` : "0.0%";

  const spendLine =
    summary.targetBudget > 0
      ? `<b>${escapeHTML(formatINR(summary.totalSpent))}</b>  <i>of ${escapeHTML(formatINR(summary.targetBudget))} budget</i>`
      : `<b>${escapeHTML(formatINR(summary.totalSpent))}</b>  <i>total spent</i>`;

  const meterLines: string[] = [];
  if (summary.targetBudget > 0) {
    meterLines.push(`<code>${progressBar(budgetRatio)}</code>  ${budgetPct}`);
  }

  const poolTable = swissTable([
    { label: "Pool Collected", value: formatINR(summary.totalDeposited) },
    { label: "Pool Spent", value: formatINR(summary.kittySpent) },
    "---",
    { label: "UPI Pool Left", value: formatINR(summary.upiLeft) },
    { label: "Cash in Hand", value: formatINR(summary.cashLeft) },
    { label: "Total Pool Left", value: formatINR(summary.remainingLiquidity) },
  ]);

  const lines = [
    `<b>Event Status</b> · <code>${escapeHTML(summary.tag)}</code>`,
    `<i>Event Manager: ${escapeHTML(summary.custodianName)} · ${pluralize(summary.memberNames.length, "Event Member", "Event Members")}</i>`,
    ``,
    spendLine,
    ...meterLines,
    ``,
    poolTable,
  ];

  if (summary.totalDeposited > 0) {
    lines.push(`Pool Used  <code>${progressBar(poolRatio)}</code>  ${poolPct}`);
  }

  lines.push(`<i>Updated ${escapeHTML(formatISTTimeOnly())}</i>`);
  return lines.join("\n");
}
