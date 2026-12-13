// Monthly Personal Digest Cron (0 0 1 * * UTC)
// Idempotent via job_runs, explicit IST previous-month math, FP8-fast AI audit (~4.5 neurons/mo).

import { BudgetsRepo } from "../db/budgets";
import { claimJobRun } from "../db/client";
import { LedgerRepo } from "../db/ledger";
import { UsersRepo } from "../db/users";
import { WorkspaceRepo } from "../db/workspace";
import { generateSpendingCritique } from "../services/ai";
import { refreshPinnedDashboard } from "../services/dashboard";
import { getOwnerId } from "../services/security";
import { TelegramClient } from "../services/telegram";
import { Env } from "../types/env";
import { renderMonthlyDigestCard } from "../ui/cards";
import { istYearMonth, previousYearMonth } from "../ui/html";

export async function runMonthlyDigestJob(env: Env, tg: TelegramClient): Promise<void> {
  const ws = await new WorkspaceRepo(env.DB).get();
  if (!ws.supergroup_id) return;

  const targetTopic = ws.topic_dashboard ?? ws.topic_personal;
  if (!targetTopic) return;

  const ownerTgId = getOwnerId(env);
  if (!ownerTgId) return;

  const targetYm = previousYearMonth(istYearMonth());
  const claimed = await claimJobRun(env.DB, `digest:${targetYm}`);
  if (!claimed) return; // Idempotency guard against cron retries

  const users = new UsersRepo(env.DB);
  const owner = await users.findByTelegramId(ownerTgId);
  if (!owner) return;

  const budgets = new BudgetsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);

  const [monthlyBudget, overview] = await Promise.all([
    budgets.getMonthlyBudget(targetYm),
    ledger.getOwnerMonthOverview(owner.id, targetYm),
  ]);

  const totalTx = overview.personalCount + overview.tripCount;
  const aiAudit = await generateSpendingCritique(env, {
    pocketPaise: monthlyBudget.pocket_paise,
    personalPaise: overview.personalPaise,
    eventSharePaise: overview.tripSharePaise,
    txCount: totalTx,
    categories: overview.categories,
  });

  await tg.sendMessage({
    chat_id: ws.supergroup_id,
    message_thread_id: targetTopic,
    text: renderMonthlyDigestCard({
      yearMonth: targetYm,
      pocketPaise: monthlyBudget.pocket_paise,
      personalPaise: overview.personalPaise,
      eventSharePaise: overview.tripSharePaise,
      txCount: totalTx,
      categories: overview.categories,
      aiAudit,
    }),
    silent: false, // Sounded once per month
  });

  // Roll the pinned dashboard cleanly into the new month
  await refreshPinnedDashboard(env, tg, ws);
}
