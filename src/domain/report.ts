// WhatsApp & Cross-Chat Copy-Paste Shareable Trip Report (M26)

import { ParticipantNet, PoolSummary, SettlementRecord } from "../types/domain";
import { formatISTDateLabel, progressBar } from "../ui/html";
import { formatINR } from "./money";

export function buildShareableTripReport(params: {
  summary: PoolSummary;
  categories: { category: string; total_paise: number }[];
  members: ParticipantNet[];
  transfers: SettlementRecord[];
  parityDeltaPaise: number;
  parityAllowed?: boolean;
}): string {
  const { summary, categories, members, transfers, parityDeltaPaise, parityAllowed = true } = params;
  const memberCount = Math.max(1, members.length);
  const avgPaise = Math.round(summary.totalSpent / memberCount);

  const lines: string[] = [
    `EVENT SUMMARY — ${summary.tag}`,
    `${formatISTDateLabel()} · ${members.length} Event Member${members.length === 1 ? "" : "s"}`,
    ``,
    `Total Spend: ${formatINR(summary.totalSpent)}`,
    `Per-Person Avg: ${formatINR(avgPaise)}`,
  ];

  if (summary.targetBudget > 0) {
    const ratio = summary.totalSpent / summary.targetBudget;
    const pct = (ratio * 100).toFixed(1);
    lines.push(`Budget: ${progressBar(ratio, 10)} ${pct}% of ${formatINR(summary.targetBudget)}`);
  }

  if (summary.totalDeposited > 0 || summary.kittySpent > 0) {
    lines.push(
      `Pool Collected: ${formatINR(summary.totalDeposited)} (UPI ${formatINR(summary.depositedUpi)} · Cash ${formatINR(summary.depositedCash)})`,
      `Pool Spent: ${formatINR(summary.kittySpent)} | Left: ${formatINR(summary.remainingLiquidity)} (UPI ${formatINR(summary.upiLeft)} · Cash ${formatINR(summary.cashLeft)})`
    );
  }

  if (categories.length > 0 && summary.totalSpent > 0) {
    lines.push(``, `BY CATEGORY`);
    for (const c of categories) {
      const pct = Math.round((c.total_paise / summary.totalSpent) * 100);
      lines.push(`- ${c.category}: ${formatINR(c.total_paise)} (${pct}%)`);
    }
  }

  lines.push(``, `MEMBER BREAKDOWN`);
  for (const m of members) {
    const contributed = m.paidOutOfPocket + m.kittyDeposited;
    const sign = m.balance > 0 ? "+" : "";
    lines.push(
      `- ${m.label}: Contributed ${formatINR(contributed)} | Share ${formatINR(m.totalShare)} | Net ${sign}${formatINR(m.balance)}`
    );
  }

  lines.push(``, `SETTLEMENT TRANSFERS (${transfers.length})`);
  if (transfers.length === 0) {
    lines.push(`All settled — no transfers pending.`);
  } else {
    transfers.forEach((t, idx) => {
      lines.push(`${idx + 1}. ${t.from_label} -> ${t.to_label}: ${formatINR(t.amount_paise)}`);
    });
  }

  lines.push(
    ``,
    parityDeltaPaise === 0
      ? `Rounding Dust: ₹0.00 (Exact)`
      : parityAllowed
        ? `Rounding Dust: ${formatINR(Math.abs(parityDeltaPaise))} (Within ₹1.00 parity)`
        : `Rounding Dust warning: ${formatINR(parityDeltaPaise)} (Check Ledger)`
  );

  return lines.join("\n");
}
