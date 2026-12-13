import { BalanceRepo } from "../db/balance";
import { BudgetsRepo } from "../db/budgets";
import { IousRepo } from "../db/ious";
import { LedgerRepo } from "../db/ledger";
import { UsersRepo } from "../db/users";
import { WorkspaceRepo } from "../db/workspace";
import { Env } from "../types/env";
import { Category, WorkspaceConfig } from "../types/domain";
import { renderBudgetThresholdAlertCard, renderMonthlyDashboardCard } from "../ui/cards";
import { daysRemainingInMonthIST, istYearMonth } from "../ui/html";
import { dashboardKeyboard } from "../ui/keyboards";
import { getOwnerId } from "./security";
import { TelegramClient } from "./telegram";

export async function refreshPinnedDashboard(
  env: Env,
  tg: TelegramClient,
  ws: WorkspaceConfig,
  opts?: { forceRepin?: boolean }
): Promise<boolean> {
  if (!ws.supergroup_id || !ws.topic_dashboard) return false;

  const ownerTgId = getOwnerId(env);
  if (!ownerTgId) return false;

  const users = new UsersRepo(env.DB);
  const owner = await users.findByTelegramId(ownerTgId);
  if (!owner) return false;

  const ym = istYearMonth();
  const budgets = new BudgetsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);
  const ious = new IousRepo(env.DB);
  const balance = new BalanceRepo(env.DB);

  const [monthly, catBudgets, overview, iouSummary, topupSummary] = await Promise.all([
    budgets.getMonthlyBudget(ym),
    budgets.listCategoryBudgets(ym),
    ledger.getOwnerMonthOverview(owner.id, ym),
    ious.getTotalOpenSummary().catch(() => ({ totalRemainingPaise: 0, openCount: 0, personCount: 0 })),
    balance.getMonthTopupSummary(ym).catch(() => ({ totalPaise: 0, count: 0 })),
  ]);

  const capMap = new Map<string, number>();
  for (const cb of catBudgets) capMap.set(cb.category, cb.cap_paise);

  const topCategories = overview.categories.slice(0, 4).map((c) => ({
    category: c.category,
    spent_paise: c.total_paise,
    cap_paise: capMap.get(c.category) ?? null,
  }));

  const text = renderMonthlyDashboardCard({
    yearMonth: ym,
    pocketPaise: monthly.pocket_paise,
    spendCapPaise: monthly.spend_cap_paise,
    personalPaise: overview.personalPaise,
    personalCount: overview.personalCount,
    tripSharePaise: overview.tripSharePaise,
    activeTripsCount: overview.activeTripsCount,
    daysLeft: daysRemainingInMonthIST(),
    topCategories,
    owedToYouPaise: iouSummary.totalRemainingPaise,
    owedOpenCount: iouSummary.openCount,
    topupsPaise: topupSummary.totalPaise,
    topupsCount: topupSummary.count,
  });

  const markup = dashboardKeyboard(overview.activeTripsCount, iouSummary.openCount);

  if (ws.dashboard_message_id) {
    const edited = await tg.safeEditMessageText({
      chat_id: ws.supergroup_id,
      message_id: ws.dashboard_message_id,
      text,
      reply_markup: markup,
    });
    if (edited.ok) {
      if (opts?.forceRepin) {
        await tg.pinChatMessage(ws.supergroup_id, ws.dashboard_message_id, true);
      }
      return true;
    }
  }

  // Fallback: send & pin fresh dashboard if deleted or never created
  const sent = await tg.sendMessage({
    chat_id: ws.supergroup_id,
    message_thread_id: ws.topic_dashboard,
    text,
    reply_markup: markup,
    silent: true,
  });
  if (sent.ok && sent.result?.message_id) {
    const wsRepo = new WorkspaceRepo(env.DB);
    await wsRepo.setDashboardMessageId(sent.result.message_id);
    await tg.pinChatMessage(ws.supergroup_id, sent.result.message_id, true);
    return true;
  }
  return false;
}

export async function checkAndAlertCategoryBudget(params: {
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
  ownerUserId: number;
  category: Category;
  expenseDate: string;
}): Promise<void> {
  const { env, tg, ws, ownerUserId, category, expenseDate } = params;
  if (!ws.supergroup_id || !ws.topic_reminders) return;

  const ym = expenseDate.slice(0, 7);
  const budgets = new BudgetsRepo(env.DB);
  const catBudget = await budgets.getCategoryBudget(ym, category);
  if (!catBudget || catBudget.cap_paise <= 0) return;

  const ledger = new LedgerRepo(env.DB);
  const spent = await ledger.getOwnerMonthlyCategorySpend(ownerUserId, ym, category);
  const ratio = spent / catBudget.cap_paise;

  let triggerLevel: 80 | 100 | null = null;
  if (ratio >= 1 && catBudget.warned_100 === 0) triggerLevel = 100;
  else if (ratio >= 0.8 && catBudget.warned_80 === 0) triggerLevel = 80;

  if (!triggerLevel) return;

  await budgets.markCategoryWarned(ym, category, triggerLevel);
  if (triggerLevel === 100 && catBudget.warned_80 === 0) {
    await budgets.markCategoryWarned(ym, category, 80);
  }

  await tg.sendMessage({
    chat_id: ws.supergroup_id,
    message_thread_id: ws.topic_reminders,
    text: renderBudgetThresholdAlertCard({
      category,
      spentPaise: spent,
      capPaise: catBudget.cap_paise,
      daysLeft: daysRemainingInMonthIST(),
    }),
    silent: false, // Sounded alert in Reminders
  });
}
