// Live Main Menu & Settings Hub view builders shared by commands and in-place callbacks

import { BudgetsRepo } from "../db/budgets";
import { EventsRepo } from "../db/events";
import { IousRepo } from "../db/ious";
import { LedgerRepo } from "../db/ledger";
import { Env } from "../types/env";
import { UserRecord, WorkspaceConfig } from "../types/domain";
import { InlineKeyboardMarkup } from "../types/telegram";
import { renderMainMenuCard, renderSettingsHubCard } from "../ui/cards";
import { istYearMonth } from "../ui/html";
import { mainMenuKeyboard, settingsHubKeyboard } from "../ui/keyboards";

export async function buildMainMenuView(
  env: Env,
  ws: WorkspaceConfig,
  actor: UserRecord
): Promise<{ text: string; replyMarkup: InlineKeyboardMarkup }> {
  const ym = istYearMonth();
  const budgets = new BudgetsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);
  const ious = new IousRepo(env.DB);
  const events = new EventsRepo(env.DB);

  const [monthly, overview, iouSummary, activeEvents] = await Promise.all([
    budgets.getMonthlyBudget(ym),
    ledger.getOwnerMonthOverview(actor.id, ym),
    ious.getTotalOpenSummary().catch(() => ({ totalRemainingPaise: 0, openCount: 0, personCount: 0 })),
    events.listActive(),
  ]);

  const monthSpentPaise = overview.personalPaise + overview.tripSharePaise;
  const effectiveBudgetPaise = monthly.spend_cap_paise > 0 ? monthly.spend_cap_paise : monthly.pocket_paise;

  return {
    text: renderMainMenuCard({
      yearMonth: ym,
      monthSpentPaise,
      effectiveBudgetPaise,
      owedPaise: iouSummary.totalRemainingPaise,
      owedOpenCount: iouSummary.openCount,
      activeEventsCount: activeEvents.length,
      tone: ws.tone,
      remindersOn: actor.reminder_opt_in === 1,
      configured: Boolean(ws.supergroup_id),
    }),
    replyMarkup: mainMenuKeyboard({
      activeEventsCount: activeEvents.length,
      owedOpenCount: iouSummary.openCount,
    }),
  };
}

export async function buildSettingsHubView(
  env: Env,
  ws: WorkspaceConfig,
  actor: UserRecord,
  notice?: string
): Promise<{ text: string; replyMarkup: InlineKeyboardMarkup }> {
  const ym = istYearMonth();
  const budgets = new BudgetsRepo(env.DB);
  const monthly = await budgets.getMonthlyBudget(ym);
  const remindersOn = actor.reminder_opt_in === 1;

  return {
    text: renderSettingsHubCard({
      configured: Boolean(ws.supergroup_id),
      tone: ws.tone,
      remindersOn,
      pocketPaise: monthly.pocket_paise,
      spendCapPaise: monthly.spend_cap_paise,
      yearMonth: ym,
      notice,
    }),
    replyMarkup: settingsHubKeyboard({
      tone: ws.tone,
      remindersOn,
    }),
  };
}
