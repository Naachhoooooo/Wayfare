import { BalanceRepo } from "../db/balance";
import { BudgetsRepo } from "../db/budgets";
import { EventsRepo } from "../db/events";
import { IousRepo } from "../db/ious";
import { LedgerRepo } from "../db/ledger";
import { MirrorsRepo } from "../db/mirrors";
import { TrackersRepo } from "../db/trackers";
import { UsersRepo } from "../db/users";
import { WorkspaceRepo } from "../db/workspace";
import { Env } from "../types/env";
import { Category, WorkspaceConfig } from "../types/domain";
import {
  renderBudgetThresholdAlertCard,
  renderMonthlyDashboardCard,
  renderPoolStatusCard,
  renderTrackerDashboardCard,
  StartHomeSnapshot,
} from "../ui/cards";
import { daysRemainingInMonthIST, istYearMonth } from "../ui/html";
import {
  dashboardKeyboard,
  poolStatusKeyboard,
  trackerDashboardKeyboard,
} from "../ui/keyboards";
import { sendToEventGroupWithRecovery } from "./mirror";
import { getOwnerId } from "./security";
import { TelegramClient } from "./telegram";

export interface RefreshDashboardOptions {
  forceRepin?: boolean;
  repostFresh?: boolean;
  dmChatId?: string;
  targetSurface?: "ALL" | "SUPERGROUP" | "DM";
}

export async function buildStartHomeSnapshot(
  env: Env,
  ownerUserId: number
): Promise<StartHomeSnapshot> {
  const ym = istYearMonth();
  const budgets = new BudgetsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);
  const ious = new IousRepo(env.DB);
  const trackers = new TrackersRepo(env.DB);
  const mirrors = new MirrorsRepo(env.DB);

  const [monthly, overview, iouSummary, activeTrackers, activeMirrors] = await Promise.all([
    budgets.getMonthlyBudget(ym),
    ledger.getOwnerMonthOverview(ownerUserId, ym),
    ious.getTotalOpenSummary().catch(() => ({ totalRemainingPaise: 0, openCount: 0, personCount: 0 })),
    trackers.listActive().catch(() => []),
    mirrors.listActive().catch(() => []),
  ]);

  return {
    yearMonth: ym,
    pocketPaise: monthly.pocket_paise,
    spendCapPaise: monthly.spend_cap_paise,
    personalPaise: overview.personalPaise,
    personalCount: overview.personalCount,
    alreadyPaidPaise: overview.alreadyPaidPaise,
    alreadyPaidCount: overview.alreadyPaidCount,
    tripSharePaise: overview.tripSharePaise,
    activeEventsCount: overview.activeTripsCount,
    activeLedgersCount: activeTrackers.length,
    owedToYouPaise: iouSummary.totalRemainingPaise,
    owedOpenCount: iouSummary.openCount,
    linkedMirrorsCount: activeMirrors.length,
    daysLeft: daysRemainingInMonthIST(),
  };
}

export async function refreshPinnedDashboard(
  env: Env,
  tg: TelegramClient,
  ws: WorkspaceConfig,
  opts?: RefreshDashboardOptions
): Promise<boolean> {
  const targetSurface = opts?.targetSurface ?? "ALL";
  const canSyncSupergroup =
    (targetSurface === "ALL" || targetSurface === "SUPERGROUP") &&
    Boolean(ws.supergroup_id && ws.topic_dashboard);

  const dmChatId = opts?.dmChatId ?? ws.dm_chat_id;
  const canSyncDm =
    (targetSurface === "ALL" || targetSurface === "DM") && Boolean(dmChatId);

  if (!canSyncSupergroup && !canSyncDm) return false;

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
  const wsRepo = new WorkspaceRepo(env.DB);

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
    alreadyPaidPaise: overview.alreadyPaidPaise,
    alreadyPaidCount: overview.alreadyPaidCount,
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
  let anyOk = false;

  // 1. Owner Supergroup #Dashboard Topic
  if (canSyncSupergroup && ws.supergroup_id && ws.topic_dashboard) {
    let editedOk = false;
    if (ws.dashboard_message_id && !opts?.repostFresh) {
      const edited = await tg.safeEditMessageText({
        chat_id: ws.supergroup_id,
        message_id: ws.dashboard_message_id,
        text,
        reply_markup: markup,
      });
      if (edited.ok) {
        editedOk = true;
        if (opts?.forceRepin) {
          await tg.pinChatMessage(ws.supergroup_id, ws.dashboard_message_id, true);
        }
        anyOk = true;
      }
    }

    if (!editedOk) {
      if (ws.dashboard_message_id && opts?.repostFresh) {
        await tg.deleteMessage(ws.supergroup_id, ws.dashboard_message_id);
      }
      const sent = await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: ws.topic_dashboard,
        text,
        reply_markup: markup,
        silent: true,
      });
      if (sent.ok && sent.result?.message_id) {
        await wsRepo.setDashboardMessageId(sent.result.message_id);
        await tg.pinChatMessage(ws.supergroup_id, sent.result.message_id, true);
        anyOk = true;
      }
    }
  }

  // 2. Owner Private Bot DM
  if (canSyncDm && dmChatId) {
    let editedOk = false;
    if (ws.dm_dashboard_message_id && !opts?.repostFresh) {
      const edited = await tg.safeEditMessageText({
        chat_id: dmChatId,
        message_id: ws.dm_dashboard_message_id,
        text,
        reply_markup: markup,
      });
      if (edited.ok) {
        editedOk = true;
        if (opts?.forceRepin) {
          await tg.pinChatMessage(dmChatId, ws.dm_dashboard_message_id, true);
        }
        anyOk = true;
      }
    }

    if (!editedOk) {
      if (ws.dm_dashboard_message_id && opts?.repostFresh) {
        await tg.deleteMessage(dmChatId, ws.dm_dashboard_message_id);
      }
      const sent = await tg.sendMessage({
        chat_id: dmChatId,
        text,
        reply_markup: markup,
        silent: true,
      });
      if (sent.ok && sent.result?.message_id) {
        await wsRepo.setDmDashboard(dmChatId, sent.result.message_id);
        await tg.pinChatMessage(dmChatId, sent.result.message_id, true);
        anyOk = true;
      }
    }
  }

  return anyOk;
}

export interface RefreshEventDashboardOptions {
  forceRepin?: boolean;
  repostFresh?: boolean;
  targetSurface?: "ALL" | "TOPIC" | "MIRROR";
}

export async function refreshEventPinnedDashboards(
  env: Env,
  tg: TelegramClient,
  ws: WorkspaceConfig,
  eventId: number,
  opts?: RefreshEventDashboardOptions
): Promise<boolean> {
  const eventsRepo = new EventsRepo(env.DB);
  const mirrorsRepo = new MirrorsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);

  const [event, summary, mirror] = await Promise.all([
    eventsRepo.getById(eventId),
    ledger.getPoolSummary(eventId),
    mirrorsRepo.getByEventId(eventId),
  ]);
  if (!event || !summary) return false;

  const targetSurface = opts?.targetSurface ?? "ALL";
  const text = renderPoolStatusCard(summary);
  let anyOk = false;

  // 1. Owner Supergroup #Event Topic
  if (
    (targetSurface === "ALL" || targetSurface === "TOPIC") &&
    ws.supergroup_id &&
    event.thread_id
  ) {
    const markup = poolStatusKeyboard(event.id, true);
    let editedOk = false;
    if (event.dashboard_message_id && !opts?.repostFresh) {
      const edited = await tg.safeEditMessageText({
        chat_id: ws.supergroup_id,
        message_id: event.dashboard_message_id,
        text,
        reply_markup: markup,
      });
      if (edited.ok) {
        editedOk = true;
        if (opts?.forceRepin) {
          await tg.pinChatMessage(ws.supergroup_id, event.dashboard_message_id, true);
        }
        anyOk = true;
      }
    }

    if (!editedOk) {
      if (event.dashboard_message_id && opts?.repostFresh) {
        await tg.deleteMessage(ws.supergroup_id, event.dashboard_message_id);
      }
      const sent = await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: event.thread_id,
        text,
        reply_markup: markup,
        silent: true,
      });
      if (sent.ok && sent.result?.message_id) {
        await eventsRepo.setDashboardMessageId(event.id, sent.result.message_id);
        await tg.pinChatMessage(ws.supergroup_id, sent.result.message_id, true);
        anyOk = true;
      }
    }
  }

  // 2. Linked Event Group (skip when mirror sync is paused)
  if (
    (targetSurface === "ALL" || targetSurface === "MIRROR") &&
    mirror &&
    mirror.is_paused !== 1
  ) {
    const markup = poolStatusKeyboard(event.id, false);
    let editedOk = false;
    if (mirror.dashboard_message_id && !opts?.repostFresh) {
      const edited = await tg.safeEditMessageText({
        chat_id: mirror.mirror_chat_id,
        message_id: mirror.dashboard_message_id,
        text,
        reply_markup: markup,
      });
      if (edited.ok) {
        editedOk = true;
        if (opts?.forceRepin) {
          await tg.pinChatMessage(mirror.mirror_chat_id, mirror.dashboard_message_id, true);
        }
        anyOk = true;
      }
    }

    if (!editedOk) {
      if (mirror.dashboard_message_id && opts?.repostFresh) {
        await tg.deleteMessage(mirror.mirror_chat_id, mirror.dashboard_message_id);
      }
      const sent = await sendToEventGroupWithRecovery({
        env,
        tg,
        ws,
        mirror,
        text,
        replyMarkup: markup,
        silent: true,
      });
      if (sent.ok && sent.result?.message_id) {
        await mirrorsRepo.setDashboardMessageId(event.id, sent.result.message_id);
        // Pin gracefully (if bot lacks pin permission in a regular group, Telegram returns an error we safely ignore)
        const activeMirror = (await mirrorsRepo.getByEventId(event.id)) ?? mirror;
        await tg.pinChatMessage(activeMirror.mirror_chat_id, sent.result.message_id, true);
        anyOk = true;
      }
    }
  }

  return anyOk;
}

export async function refreshAllEventPinnedDashboards(
  env: Env,
  tg: TelegramClient,
  ws: WorkspaceConfig,
  opts?: { forceRepin?: boolean }
): Promise<number> {
  const eventsRepo = new EventsRepo(env.DB);
  const activeEvents = await eventsRepo.listActive();

  const trackersRepo = new TrackersRepo(env.DB);
  const activeTrackers = await trackersRepo.listActive().catch(() => []);
  const soloTopicTrackers = activeTrackers.filter((t) => Boolean(t.thread_id));

  const [eventResults] = await Promise.all([
    Promise.all(
      activeEvents.map((e) =>
        refreshEventPinnedDashboards(env, tg, ws, e.id, { forceRepin: opts?.forceRepin }).catch(
          () => false
        )
      )
    ),
    Promise.all(
      soloTopicTrackers.map((t) =>
        refreshTrackerPinnedDashboard(env, tg, ws, t.id, { forceRepin: opts?.forceRepin }).catch(
          () => false
        )
      )
    ),
  ]);
  return eventResults.filter(Boolean).length;
}

export async function refreshTrackerPinnedDashboard(
  env: Env,
  tg: TelegramClient,
  ws: WorkspaceConfig,
  trackerId: number,
  opts?: { forceRepin?: boolean; repostFresh?: boolean }
): Promise<boolean> {
  if (!ws.supergroup_id) return false;
  const trackersRepo = new TrackersRepo(env.DB);
  const summary = await trackersRepo.getSummary(trackerId, istYearMonth());
  if (!summary || !summary.tracker.thread_id) return false;

  const { tracker } = summary;
  const text = renderTrackerDashboardCard(summary);
  const markup = trackerDashboardKeyboard(tracker, false);

  let editedOk = false;
  if (tracker.dashboard_message_id && !opts?.repostFresh) {
    const edited = await tg.safeEditMessageText({
      chat_id: ws.supergroup_id,
      message_id: tracker.dashboard_message_id,
      text,
      reply_markup: markup,
    });
    if (edited.ok || edited.unchanged) {
      editedOk = true;
      if (opts?.forceRepin) {
        await tg.pinChatMessage(ws.supergroup_id, tracker.dashboard_message_id, true);
      }
      return true;
    }
  }

  if (!editedOk) {
    if (tracker.dashboard_message_id && opts?.repostFresh) {
      await tg.deleteMessage(ws.supergroup_id, tracker.dashboard_message_id);
    }
    const sent = await tg.sendMessage({
      chat_id: ws.supergroup_id,
      message_thread_id: tracker.thread_id ?? undefined,
      text,
      reply_markup: markup,
      silent: true,
    });
    if (sent.ok && sent.result?.message_id) {
      await trackersRepo.setDashboardMessageId(tracker.id, sent.result.message_id);
      await tg.pinChatMessage(ws.supergroup_id, sent.result.message_id, true);
      return true;
    }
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
