// Cloudflare Workers AI Monthly Spending Auditor
// Uses active Nov 2026 @cf/meta/llama-3.1-8b-instruct-fp8-fast (~4.5 neurons/month) with automatic fallback.

import { Env } from "../types/env";
import { formatINR } from "../domain/money";

const PRIMARY_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";
const FALLBACK_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export async function generateSpendingCritique(
  env: Env,
  stats: {
    pocketPaise: number;
    personalPaise: number;
    eventSharePaise: number;
    txCount: number;
    categories: { category: string; total_paise: number; tx_count: number }[];
  }
): Promise<string> {
  const fallback =
    "Spending held steady. Review your top discretionary category before locking next month's budget.";
  const totalPaise = stats.personalPaise + stats.eventSharePaise;
  if (totalPaise <= 0) {
    return "Zero tracked spend last month. Log daily spends consistently to unlock monthly trend notes.";
  }
  if (!env.AI) return fallback;

  const topCats = stats.categories
    .slice(0, 5)
    .map((c) => {
      const pct = totalPaise > 0 ? Math.round((c.total_paise / totalPaise) * 100) : 0;
      return `${c.category}: ${formatINR(c.total_paise)} (${pct}%, ${c.tx_count} tx)`;
    })
    .join(", ");

  const prompt = [
    "You are a concise personal finance auditor. Reply in exactly 2 sharp sentences using ₹ currency.",
    `Pocket: ${formatINR(stats.pocketPaise)} | Personal: ${formatINR(stats.personalPaise)} | Event Shares: ${formatINR(stats.eventSharePaise)} | Total: ${formatINR(totalPaise)} (${stats.txCount} tx).`,
    `Top Categories: ${topCats}.`,
    "Identify the biggest spend driver and suggest one specific ₹ target to cut next month. No greeting or fluff.",
  ].join("\n");

  const models = [env.AI_MODEL || PRIMARY_MODEL, FALLBACK_MODEL];
  for (const model of models) {
    try {
      const res = await env.AI.run(model as any, {
        messages: [{ role: "user", content: prompt }],
        max_tokens: 120,
        temperature: 0.4,
      });
      const text = (res as { response?: string })?.response?.trim();
      if (text && text.length > 15) return text;
    } catch (err) {
      console.warn(`Workers AI model ${model} failed, trying fallback:`, err);
    }
  }
  return fallback;
}
