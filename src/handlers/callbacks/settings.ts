import { CB, UNDO_TTL_SECONDS } from "../../config/constants";
import { ActionsRepo } from "../../db/actions";
import { BudgetsRepo } from "../../db/budgets";
import { EventsRepo } from "../../db/events";
import { IousRepo, iouRemainingPaise } from "../../db/ious";
import { LedgerRepo } from "../../db/ledger";
import { MirrorsRepo } from "../../db/mirrors";
import { RemindersRepo } from "../../db/reminders";
import { UsersRepo } from "../../db/users";
import { WorkspaceRepo } from "../../db/workspace";
import { buildPersonalCsv } from "../../domain/csv";
import { formatINR } from "../../domain/money";
import { logAuditEvent } from "../../services/audit";
import {
  refreshAllEventPinnedDashboards,
  refreshEventPinnedDashboards,
  refreshPinnedDashboard,
} from "../../services/dashboard";
import { sendToEventGroupWithRecovery } from "../../services/mirror";
import {
  runPeriodicRemindersPass,
  syncPinnedRemindersSettingsCard,
} from "../../services/reminders";
import { TelegramClient } from "../../services/telegram";
import { Env } from "../../types/env";
import { Category, ReminderCadenceHours, UserRecord, WorkspaceConfig } from "../../types/domain";
import { TelegramCallbackQuery } from "../../types/telegram";
import {
  renderActiveEventsCard,
  renderBudgetUndoneCard,
  renderCapAppliedCard,
  renderConfigRelinkCard,
  renderCsvExportCaption,
  renderHelpCard,
  renderHelpQuickCard,
  renderMembersPanelCard,
  renderOwedListCard,
  renderPeriodSummaryCard,
  renderReminderResolvedCard,
  renderRemindersSettingsCard,
  renderReminderSnoozedCard,
  renderTopicOnboardingCard,
  renderWipedEventCard,
} from "../../ui/cards";
import {
  escapeHTML,
  formatCadenceLabel,
  formatDisplayDate,
  formatYearMonthShort,
  istDateString,
  istYearMonth,
} from "../../ui/html";
import {
  activeEventsKeyboard,
  adjustmentOwnerKeyboard,
  configRelinkKeyboard,
  helpFullKeyboard,
  helpQuickKeyboard,
  membersPanelKeyboard,
  owedPickerKeyboard,
  periodSummaryKeyboard,
  remindersSettingsKeyboard,
  topicOnboardingKeyboard,
  undoWipeKeyboard,
} from "../../ui/keyboards";
import { buildConfigPanelView, runWorkspaceProvisioning } from "../config";

export async function handleSettingsAndDashboardCallbacks(params: {
  cq: TelegramCallbackQuery;
  data: string;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  actor: UserRecord;
  actorLabel: string;
  ownerActor: boolean;
}): Promise<boolean> {
  const { cq, data, env, tg, ctx, ws, actor, actorLabel, ownerActor } = params;
  const msg = cq.message;
  if (!ownerActor || !msg) return false;

  const actions = new ActionsRepo(env.DB);
  const budgets = new BudgetsRepo(env.DB);
  const events = new EventsRepo(env.DB);
  const ious = new IousRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);
  const mirrors = new MirrorsRepo(env.DB);
  const reminders = new RemindersRepo(env.DB);
  const users = new UsersRepo(env.DB);
  const wsRepo = new WorkspaceRepo(env.DB);

  const isPinnedDashboard =
    msg.message_id === ws.dashboard_message_id ||
    msg.message_id === ws.dm_dashboard_message_id ||
    (msg.text || "").includes("Live Dashboard") ||
    (msg.text || "").includes("Left to Spend");

  // Dashboard / Home / Repayment shortcut to Owed to You list
  if (data === CB.DASH_OWED) {
    const openIous = await ious.listOpen();
    const { markup, page, totalPages } = owedPickerKeyboard({ ious: openIous, page: 1 });
    const text = renderOwedListCard({ ious: openIous, page, totalPages });
    if (isPinnedDashboard) {
      await tg.sendMessage({
        chat_id: msg.chat.id,
        message_thread_id: msg.message_thread_id,
        text,
        reply_markup: markup,
        silent: true,
      });
    } else {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text,
        reply_markup: markup,
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  if (data.startsWith(CB.CFG_RECHECK)) {
    const targetChatId = data.slice(CB.CFG_RECHECK.length).trim();
    if (!/^-100\d+$/.test(targetChatId)) {
      await tg.answerCallbackQuery(cq.id, "Invalid chat ID.", true);
      return true;
    }
    const outcome = await runWorkspaceProvisioning({
      targetChatId,
      actorUser: cq.from,
      env,
      tg,
      ws,
    });
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: outcome.text,
      ...(outcome.replyMarkup ? { reply_markup: outcome.replyMarkup } : {}),
    });
    await tg.answerCallbackQuery(cq.id, outcome.ok ? "Workspace ready!" : "Permissions still missing");
    return true;
  }

  // Linked Chat Config Panel — View / Back to Config
  if (data === CB.CFG_VIEW) {
    if (!ws.supergroup_id) {
      await tg.answerCallbackQuery(cq.id, "No linked workspace chat yet.", true);
      return true;
    }
    const panel = await buildConfigPanelView({ tg, ws, actor });
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: panel.text,
      reply_markup: panel.replyMarkup,
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Linked Chat Config Panel — Verify & Repair Topics
  if (data === CB.CFG_VERIFY) {
    if (!ws.supergroup_id) {
      await tg.answerCallbackQuery(cq.id, "No linked workspace chat yet.", true);
      return true;
    }
    const outcome = await runWorkspaceProvisioning({
      targetChatId: ws.supergroup_id,
      actorUser: cq.from,
      env,
      tg,
      ws,
    });
    if (!outcome.ok) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: outcome.text,
        ...(outcome.replyMarkup ? { reply_markup: outcome.replyMarkup } : {}),
      });
      await tg.answerCallbackQuery(cq.id, "Permissions missing", true);
      return true;
    }
    const refreshedWs = await wsRepo.get();
    const panel = await buildConfigPanelView({
      tg,
      ws: refreshedWs,
      actor,
      notice: "All 5 topics verified and synced.",
    });
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: panel.text,
      reply_markup: panel.replyMarkup,
    });
    await tg.answerCallbackQuery(cq.id, "Topics verified");
    return true;
  }

  // Linked Chat Config Panel — Re-pin Dashboards (Supergroup + DM + Active Events)
  if (data === CB.CFG_REPIN) {
    if (!ws.supergroup_id) {
      await tg.answerCallbackQuery(cq.id, "No linked workspace chat yet.", true);
      return true;
    }
    const [pinned, eventCount] = await Promise.all([
      refreshPinnedDashboard(env, tg, ws, { forceRepin: true }),
      refreshAllEventPinnedDashboards(env, tg, ws, { forceRepin: true }),
    ]);
    const refreshedWs = await wsRepo.get();
    const panel = await buildConfigPanelView({
      tg,
      ws: refreshedWs,
      actor,
      notice: pinned
        ? eventCount > 0
          ? `Dashboards refreshed & pinned (${eventCount} active event${eventCount === 1 ? "" : "s"}).`
          : "Dashboards refreshed and pinned."
        : "Could not pin Dashboard — verify Pin Messages permission.",
    });
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: panel.text,
      reply_markup: panel.replyMarkup,
    });
    await tg.answerCallbackQuery(cq.id, pinned ? "Dashboards re-pinned" : "Pin failed");
    return true;
  }

  // Settings Panel -> Reminders Settings (in-place)
  if (data === CB.CFG_REMINDERS) {
    const isInRemindersTopic =
      Boolean(ws.topic_reminders) && msg.message_thread_id === ws.topic_reminders;
    const includeBackToConfig = !isInRemindersTopic && Boolean(ws.supergroup_id);
    const text = renderRemindersSettingsCard({
      cadenceHours: ws.reminder_cadence_hours,
      splitNudgesOn: actor.reminder_opt_in === 1,
      iouRemindersOn: ws.iou_reminders_enabled === 1,
      isPinnedInTopic: Boolean(ws.reminders_settings_message_id),
    });
    const markup = remindersSettingsKeyboard({
      cadenceHours: ws.reminder_cadence_hours,
      splitNudgesOn: actor.reminder_opt_in === 1,
      iouRemindersOn: ws.iou_reminders_enabled === 1,
      includeBackToConfig,
    });
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text,
      reply_markup: markup,
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Reminders Settings -> Select Periodic Cadence (0 | 24 | 72 | 168)
  if (data.startsWith(CB.REM_CADENCE)) {
    const raw = Number.parseInt(data.slice(CB.REM_CADENCE.length), 10);
    const validCadences: ReminderCadenceHours[] = [0, 24, 72, 168];
    const cadence = validCadences.includes(raw as ReminderCadenceHours)
      ? (raw as ReminderCadenceHours)
      : 72;
    await wsRepo.setReminderCadence(cadence);
    const updatedWs: WorkspaceConfig = { ...ws, reminder_cadence_hours: cadence };
    const isPinnedSelf =
      Boolean(ws.supergroup_id) &&
      String(msg.chat.id) === ws.supergroup_id &&
      msg.message_id === ws.reminders_settings_message_id;
    const includeBackToConfig =
      !isPinnedSelf &&
      Boolean(ws.supergroup_id) &&
      msg.message_thread_id !== ws.topic_reminders;

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderRemindersSettingsCard({
        cadenceHours: cadence,
        splitNudgesOn: actor.reminder_opt_in === 1,
        iouRemindersOn: updatedWs.iou_reminders_enabled === 1,
        isPinnedInTopic: Boolean(updatedWs.reminders_settings_message_id),
        notice: `Periodic cadence updated to ${formatCadenceLabel(cadence)}.`,
      }),
      reply_markup: remindersSettingsKeyboard({
        cadenceHours: cadence,
        splitNudgesOn: actor.reminder_opt_in === 1,
        iouRemindersOn: updatedWs.iou_reminders_enabled === 1,
        includeBackToConfig,
      }),
    });
    if (!isPinnedSelf && updatedWs.reminders_settings_message_id) {
      ctx.waitUntil(
        syncPinnedRemindersSettingsCard({ env, tg, ws: updatedWs, actor }).catch(() => undefined)
      );
    }
    await tg.answerCallbackQuery(cq.id, `Cadence: ${formatCadenceLabel(cadence)}`);
    return true;
  }

  // Reminders Settings -> Toggle IOU Periodic Reminders
  if (data === CB.REM_TOGGLE_IOU) {
    const nextOn = ws.iou_reminders_enabled !== 1;
    await wsRepo.setIouRemindersEnabled(nextOn);
    const updatedWs: WorkspaceConfig = { ...ws, iou_reminders_enabled: nextOn ? 1 : 0 };
    const isPinnedSelf =
      Boolean(ws.supergroup_id) &&
      String(msg.chat.id) === ws.supergroup_id &&
      msg.message_id === ws.reminders_settings_message_id;
    const includeBackToConfig =
      !isPinnedSelf &&
      Boolean(ws.supergroup_id) &&
      msg.message_thread_id !== ws.topic_reminders;

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderRemindersSettingsCard({
        cadenceHours: updatedWs.reminder_cadence_hours,
        splitNudgesOn: actor.reminder_opt_in === 1,
        iouRemindersOn: nextOn,
        isPinnedInTopic: Boolean(updatedWs.reminders_settings_message_id),
        notice: nextOn ? "IOU collection reminders turned ON." : "IOU collection reminders turned OFF.",
      }),
      reply_markup: remindersSettingsKeyboard({
        cadenceHours: updatedWs.reminder_cadence_hours,
        splitNudgesOn: actor.reminder_opt_in === 1,
        iouRemindersOn: nextOn,
        includeBackToConfig,
      }),
    });
    if (!isPinnedSelf && updatedWs.reminders_settings_message_id) {
      ctx.waitUntil(
        syncPinnedRemindersSettingsCard({ env, tg, ws: updatedWs, actor }).catch(() => undefined)
      );
    }
    await tg.answerCallbackQuery(cq.id, nextOn ? "IOU reminders ON" : "IOU reminders OFF");
    return true;
  }

  // Reminders Settings -> Toggle Automated Split Nudges (also preserves legacy CB.CFG_NUDGE)
  if (data === CB.REM_TOGGLE_SPLIT || data === CB.CFG_NUDGE) {
    const nextOn = actor.reminder_opt_in !== 1;
    await users.setGlobalReminderOptIn(actor.id, nextOn);
    const updatedActor: UserRecord = { ...actor, reminder_opt_in: nextOn ? 1 : 0 };
    const isPinnedSelf =
      Boolean(ws.supergroup_id) &&
      String(msg.chat.id) === ws.supergroup_id &&
      msg.message_id === ws.reminders_settings_message_id;
    const includeBackToConfig =
      !isPinnedSelf &&
      Boolean(ws.supergroup_id) &&
      msg.message_thread_id !== ws.topic_reminders;

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderRemindersSettingsCard({
        cadenceHours: ws.reminder_cadence_hours,
        splitNudgesOn: nextOn,
        iouRemindersOn: ws.iou_reminders_enabled === 1,
        isPinnedInTopic: Boolean(ws.reminders_settings_message_id),
        notice: nextOn ? "Automated split nudges turned ON." : "Automated split nudges turned OFF.",
      }),
      reply_markup: remindersSettingsKeyboard({
        cadenceHours: ws.reminder_cadence_hours,
        splitNudgesOn: nextOn,
        iouRemindersOn: ws.iou_reminders_enabled === 1,
        includeBackToConfig,
      }),
    });
    if (!isPinnedSelf && ws.reminders_settings_message_id) {
      ctx.waitUntil(
        syncPinnedRemindersSettingsCard({ env, tg, ws, actor: updatedActor }).catch(() => undefined)
      );
    }
    await tg.answerCallbackQuery(cq.id, nextOn ? "Split nudges ON" : "Split nudges OFF");
    return true;
  }

  // Reminders Settings -> Pin Live Reminders Settings Card in #Reminders Topic
  if (data === CB.REM_PIN_SETTINGS) {
    if (!ws.supergroup_id || !ws.topic_reminders) {
      await tg.answerCallbackQuery(cq.id, "Link a Supergroup with /config first.", true);
      return true;
    }
    const pinned = await syncPinnedRemindersSettingsCard({
      env,
      tg,
      ws,
      actor,
      forcePin: true,
    });
    const refreshedWs = await wsRepo.get();
    const isPinnedSelf =
      String(msg.chat.id) === ws.supergroup_id &&
      msg.message_id === refreshedWs.reminders_settings_message_id;
    const includeBackToConfig =
      !isPinnedSelf && msg.message_thread_id !== ws.topic_reminders;

    if (!isPinnedSelf) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderRemindersSettingsCard({
          cadenceHours: refreshedWs.reminder_cadence_hours,
          splitNudgesOn: actor.reminder_opt_in === 1,
          iouRemindersOn: refreshedWs.iou_reminders_enabled === 1,
          isPinnedInTopic: Boolean(refreshedWs.reminders_settings_message_id),
          notice: pinned
            ? "Pinned live Reminders Settings inside #Reminders."
            : "Could not pin card — verify Pin Messages permission.",
        }),
        reply_markup: remindersSettingsKeyboard({
          cadenceHours: refreshedWs.reminder_cadence_hours,
          splitNudgesOn: actor.reminder_opt_in === 1,
          iouRemindersOn: refreshedWs.iou_reminders_enabled === 1,
          includeBackToConfig,
        }),
      });
    }
    await tg.answerCallbackQuery(cq.id, pinned ? "Pinned in #Reminders" : "Pin failed");
    return true;
  }

  // Reminders Settings -> Check Due Now (runs periodic pass immediately)
  if (data === CB.REM_RUN_NOW) {
    if (!ws.supergroup_id || !ws.topic_reminders) {
      await tg.answerCallbackQuery(cq.id, "Link a Supergroup with /config first.", true);
      return true;
    }
    const outcome = await runPeriodicRemindersPass({
      env,
      tg,
      ws,
      ownerActor: actor,
    });
    const summaryToast =
      outcome.totalSent > 0
        ? `Posted ${outcome.totalSent} due reminder${outcome.totalSent === 1 ? "" : "s"}`
        : "No reminders due right now";
    await tg.answerCallbackQuery(cq.id, summaryToast);
    return true;
  }

  // Linked Chat Config Panel — Relink / Change Chat (1-step back to Config)
  if (data === CB.CFG_RELINK) {
    if (!ws.supergroup_id) {
      await tg.answerCallbackQuery(cq.id, "No linked workspace chat yet.", true);
      return true;
    }
    const chatRes = await tg.getChat(ws.supergroup_id).catch(() => null);
    const chatTitle = chatRes?.ok && chatRes.result?.title ? chatRes.result.title : ws.supergroup_id;
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderConfigRelinkCard(chatTitle, ws.supergroup_id),
      reply_markup: configRelinkKeyboard(),
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Personal /pocket and /budget one-tap Undo
  if (data.startsWith(CB.BUDGET_UNDO)) {
    const token = data.slice(CB.BUDGET_UNDO.length);
    const pending = await actions.consumePendingAction(token, cq.from.id);
    if (!pending || pending.action_type !== "UNDO_BUDGET") {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Undo window expired or already undone.", true);
      return true;
    }

    const payload = JSON.parse(pending.payload_json) as
      | {
          kind: "MONTHLY";
          yearMonth: string;
          prevPocketPaise: number;
          prevSpendCapPaise: number;
          label: string;
        }
      | {
          kind: "CATEGORY";
          yearMonth: string;
          category: Category;
          prevCapPaise: number | null;
        };

    let undoneCard: string;
    if (payload.kind === "MONTHLY") {
      await budgets.restoreMonthlyBudget(payload.yearMonth, payload.prevPocketPaise, payload.prevSpendCapPaise);
      const restoredPaise =
        payload.label === "Monthly Balance" || payload.label === "Monthly Pocket"
          ? payload.prevPocketPaise
          : payload.prevSpendCapPaise;
      undoneCard = renderBudgetUndoneCard({
        yearMonth: payload.yearMonth,
        label: payload.label,
        restoredValue: restoredPaise > 0 ? formatINR(restoredPaise) : "Not set",
      });
    } else {
      if (payload.prevCapPaise !== null && payload.prevCapPaise > 0) {
        await budgets.setCategoryCap(payload.yearMonth, payload.category, payload.prevCapPaise);
      } else {
        await budgets.deleteCategoryCap(payload.yearMonth, payload.category);
      }
      undoneCard = renderBudgetUndoneCard({
        yearMonth: payload.yearMonth,
        label: `${payload.category} Budget`,
        restoredValue: payload.prevCapPaise ? formatINR(payload.prevCapPaise) : "Cleared",
      });
    }

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: undoneCard,
      reply_markup: { inline_keyboard: [] },
    });
    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
    await tg.answerCallbackQuery(cq.id, "Budget change undone");
    return true;
  }

  // Dashboard buttons
  if (data === CB.DASH_REF) {
    await refreshPinnedDashboard(env, tg, ws, {
      dmChatId: msg.chat.type === "private" ? String(msg.chat.id) : undefined,
    });
    await tg.answerCallbackQuery(cq.id, "Dashboard refreshed");
    return true;
  }

  if (
    data === CB.DASH_MONTH ||
    data === CB.VIEW_TODAY ||
    data === CB.VIEW_WEEK ||
    data === CB.VIEW_MONTH
  ) {
    const isToday = data === CB.VIEW_TODAY;
    const isWeek = data === CB.VIEW_WEEK;
    const ym = istYearMonth();
    const today = istDateString(0);
    const startDate = isToday ? today : isWeek ? istDateString(-6) : `${ym}-01`;
    const endDate = isToday ? today : isWeek ? today : `${ym}-31`;
    const { totalPaise, entries } = await ledger.getPersonalPeriodEntries(startDate, endDate);
    const text = renderPeriodSummaryCard({
      title: isToday ? "🌞 Today's Expense" : isWeek ? "📅 Last 7 Days" : "📅 Month Overview",
      subtitle: isToday
        ? formatDisplayDate(today)
        : isWeek
          ? `${startDate.slice(5)} – ${endDate.slice(5)}`
          : formatYearMonthShort(ym),
      totalPaise,
      entries,
    });
    if (data === CB.DASH_MONTH && isPinnedDashboard) {
      await tg.sendMessage({
        chat_id: msg.chat.id,
        message_thread_id:
          msg.chat.type === "private" ? undefined : (ws.topic_personal ?? msg.message_thread_id),
        text,
        reply_markup: periodSummaryKeyboard(),
        silent: true,
      });
    } else {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text,
        reply_markup: periodSummaryKeyboard(),
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  if (data === CB.DASH_TRIPS) {
    const active = await events.listActive();
    const text = renderActiveEventsCard(active);
    const markup = activeEventsKeyboard(active);
    if (isPinnedDashboard) {
      await tg.sendMessage({
        chat_id: msg.chat.id,
        message_thread_id: msg.message_thread_id,
        text,
        reply_markup: markup,
        silent: true,
      });
    } else {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text,
        reply_markup: markup,
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Two-Tier /help Quick-Start <-> Expandable Full Command Guide (simple 1-step toggle)
  if (data === CB.OPEN_HELP) {
    if (isPinnedDashboard) {
      await tg.sendMessage({
        chat_id: msg.chat.id,
        message_thread_id: msg.message_thread_id,
        text: renderHelpQuickCard(),
        reply_markup: helpQuickKeyboard(),
        silent: true,
      });
    } else {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderHelpQuickCard(),
        reply_markup: helpQuickKeyboard(),
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  if (data === CB.OPEN_HELP_FULL) {
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderHelpCard(),
      reply_markup: helpFullKeyboard(),
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  if (data === CB.DASH_CSV) {
    const ym = istYearMonth();
    const rows = await ledger.exportPersonalMonthRows(actor.id, ym);
    const total = rows.reduce((a, r) => a + (r.owner_share_paise ?? r.amount_paise), 0);
    await tg.sendTextFile({
      chat_id: msg.chat.id,
      message_thread_id:
        msg.chat.type === "private" ? undefined : (ws.topic_personal ?? msg.message_thread_id),
      filename: `wayfare-personal-${ym}.csv`,
      content: buildPersonalCsv(rows),
      caption: renderCsvExportCaption({
        label: formatYearMonthShort(ym),
        scope: "Personal + Events",
        rowCount: rows.length,
        rowUnit: "tx",
        totalPaise: total,
      }),
      silent: true,
    });
    await tg.answerCallbackQuery(cq.id, "CSV sent");
    return true;
  }

  // Cancel any pending confirm or pairing card
  if (data.startsWith(CB.CANCEL)) {
    const token = data.slice(CB.CANCEL.length);
    await actions.deletePendingAction(token);
    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Action cancelled.</i>`);
    await tg.answerCallbackQuery(cq.id, "Cancelled");
    return true;
  }

  // Confirm 60s Gate (CAP, WIPE, HARDWIPE) — Atomic TOCTOU-free consume
  if (data.startsWith(CB.CONFIRM)) {
    const token = data.slice(CB.CONFIRM.length);
    const pending = await actions.consumePendingAction(token, cq.from.id);
    if (!pending) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `<i>Confirmation expired or already processed.</i>`,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Expired", true);
      return true;
    }

    const payload = JSON.parse(pending.payload_json) as Record<string, any>;

    if (pending.action_type === "CAP") {
      const adj = await ledger.applyBudgetAdjustment(payload.eventId, payload.targetCap);
      const cardText = renderCapAppliedCard({
        adjId: adj.id,
        eventTag: adj.event_tag,
        deltaPaise: adj.actual_delta_paise,
        prevCap: adj.previous_budget_paise,
        newCap: adj.new_budget_paise,
      });
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: cardText,
        reply_markup: adjustmentOwnerKeyboard(adj.id),
      });
      await tg.answerCallbackQuery(cq.id, "Event budget updated");
      const mirror = await mirrors.getByEventId(payload.eventId);
      ctx.waitUntil(
        (async () => {
          let mId: number | null = null;
          if (mirror) {
            const mSent = await sendToEventGroupWithRecovery({ env, tg, ws, mirror, text: cardText, silent: true });
            mId = mSent.result?.message_id ?? null;
          }
          await ledger.setAdjustmentMessages(adj.id, msg.message_id, mId);
          await Promise.all([
            refreshEventPinnedDashboards(env, tg, ws, payload.eventId),
            logAuditEvent({
              env,
              tg,
              ws,
              action: "BUDGET_CHANGE",
              actorUserId: actor.id,
              actorLabel,
              refType: "ADJ",
              refId: adj.id,
              details: `updated ${adj.event_tag} budget to ${formatINR(adj.new_budget_paise)}`,
            }),
          ]);
        })()
      );
      return true;
    }

    if (pending.action_type === "WIPE") {
      await events.setStatus(payload.eventId, "ARCHIVED");
      const unlinked = await mirrors.unlinkByEventId(payload.eventId);
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderWipedEventCard(payload.eventTag),
        reply_markup: undoWipeKeyboard(payload.eventId),
      });
      await tg.answerCallbackQuery(cq.id, "Event archived");
      ctx.waitUntil(
        Promise.all([
          unlinked ? tg.leaveChat(unlinked.mirror_chat_id) : Promise.resolve(),
          refreshPinnedDashboard(env, tg, ws),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "SOFT_WIPE",
            actorUserId: actor.id,
            actorLabel,
            refType: "EVENT",
            refId: String(payload.eventId),
            details: `archived event ${payload.eventTag}`,
          }),
        ])
      );
      return true;
    }

    if (pending.action_type === "HARDWIPE") {
      const unlinked = await mirrors.unlinkByEventId(payload.eventId);
      await events.hardWipe(payload.eventId);
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `<b>Permanent Purge Complete</b>\n<code>${escapeHTML(payload.eventTag)}</code> and all associated records were permanently deleted.`,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Permanently purged");
      ctx.waitUntil(
        Promise.all([
          unlinked ? tg.leaveChat(unlinked.mirror_chat_id) : Promise.resolve(),
          refreshPinnedDashboard(env, tg, ws),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "HARD_WIPE",
            actorUserId: actor.id,
            actorLabel,
            refType: "EVENT",
            refId: String(payload.eventId),
            details: `PERMANENTLY PURGED ${payload.eventTag}`,
          }),
        ])
      );
      return true;
    }
  }

  // Restore Soft-Wiped Trip
  if (data.startsWith(CB.UNDO_WIPE)) {
    const eventId = Number.parseInt(data.slice(CB.UNDO_WIPE.length), 10);
    const evt = await events.getById(eventId, true);
    if (!evt) {
      await tg.answerCallbackQuery(cq.id, "Event not found.", true);
      return true;
    }
    await events.setStatus(evt.id, "ACTIVE");
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: `<b>Event Restored</b> · <code>${escapeHTML(evt.tag)}</code>\n<i>Event restored to active ledgers.</i>`,
      reply_markup: { inline_keyboard: [] },
    });
    await tg.answerCallbackQuery(cq.id, "Event restored");
    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "WIPE_RESTORE",
          actorUserId: actor.id,
          actorLabel,
          refType: "EVENT",
          refId: String(evt.id),
          details: `restored archived event ${evt.tag}`,
        }),
      ])
    );
    return true;
  }

  // Topic Onboarding Quick Budget (Sets budget cleanly while preserving onboarding card)
  if (data.startsWith(CB.EVT_CAP)) {
    const [threadStr, budgetStr] = data.slice(CB.EVT_CAP.length).split(":");
    const threadId = Number.parseInt(threadStr, 10);
    const budgetPaise = Number.parseInt(budgetStr, 10);
    if (!Number.isInteger(threadId) || !Number.isSafeInteger(budgetPaise) || budgetPaise <= 0) {
      await tg.answerCallbackQuery(cq.id, "Invalid budget amount.", true);
      return true;
    }
    const evt = await events.getByThreadId(threadId);
    if (!evt) {
      await tg.answerCallbackQuery(cq.id, "Event not found.", true);
      return true;
    }

    const adj = await ledger.applyBudgetAdjustment(evt.id, budgetPaise);
    const members = await events.listActiveParticipants(evt.id);
    const custodian = evt.custodian_participant_id
      ? await events.getParticipantById(evt.custodian_participant_id)
      : null;

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderTopicOnboardingCard({
        tag: evt.tag,
        custodianName: custodian?.display_name || actorLabel,
        memberNames: members.map((m) => m.display_name),
        targetBudgetPaise: adj.new_budget_paise,
      }),
      reply_markup: topicOnboardingKeyboard(threadId, evt.id),
    });
    ctx.waitUntil(refreshEventPinnedDashboards(env, tg, ws, evt.id));
    await tg.answerCallbackQuery(cq.id, `Budget set to ${formatINR(adj.new_budget_paise)}`);
    return true;
  }

  // Event Members Panel Refresh (preserves optional back-to-Event-Status button)
  if (data.startsWith(CB.MEM_REF)) {
    const [eventIdStr, modeFlag] = data.slice(CB.MEM_REF.length).split(":");
    const eventId = Number.parseInt(eventIdStr, 10);
    const includeBackToPool = modeFlag === "back";
    const evt = Number.isInteger(eventId) ? await events.getById(eventId) : null;
    if (!evt) {
      await tg.answerCallbackQuery(cq.id, "Event unavailable.", true);
      return true;
    }
    const [all, unmapped] = await Promise.all([
      events.listActiveParticipants(evt.id),
      events.listUnmappedGroupMembers(evt.id),
    ]);
    const res = await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderMembersPanelCard({
        eventTag: evt.tag,
        members: all,
        eventManagerParticipantId: evt.custodian_participant_id,
        unmappedMembers: unmapped,
      }),
      reply_markup: membersPanelKeyboard(evt.id, includeBackToPool),
    });
    await tg.answerCallbackQuery(cq.id, res.unchanged ? "Already up to date" : "Members refreshed");
    return true;
  }

  // Retroactive Full-Group Split Prompt: Include New Member(s) in Previous Full-Group Expenses
  if (data.startsWith(CB.MEM_RETRO_YES)) {
    const token = data.slice(CB.MEM_RETRO_YES.length);
    const pending = await actions.consumePendingAction(token, cq.from.id);
    if (!pending || pending.action_type !== "ADD_RETRO") {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `<i>Prompt expired or already handled.</i>`,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Expired", true);
      return true;
    }

    const payload = JSON.parse(pending.payload_json) as {
      eventId: number;
      eventTag: string;
      addedNames: string[];
    };
    const { updatedCount, totalPaise } = await ledger.resplitFullGroupExpenses(payload.eventId);
    const who = payload.addedNames.map((n) => `<code>${escapeHTML(n)}</code>`).join(", ");

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: [
        `<b>Previous Expenses Updated</b> · <code>${escapeHTML(payload.eventTag)}</code>`,
        `Re-split <b>${updatedCount}</b> full-group expense${updatedCount === 1 ? "" : "s"} (<code>${escapeHTML(formatINR(totalPaise))}</code>) to include ${who}.`,
        `<i>Custom partial splits were kept unchanged.</i>`,
      ].join("\n"),
      reply_markup: { inline_keyboard: [] },
    });
    await tg.answerCallbackQuery(cq.id, "Previous expenses updated");

    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        refreshEventPinnedDashboards(env, tg, ws, payload.eventId),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "MEMBER_RETRO_SPLIT",
          actorUserId: actor.id,
          actorLabel,
          refType: "EVENT",
          refId: String(payload.eventId),
          details: `re-split ${updatedCount} full-group expenses (${formatINR(totalPaise)}) in ${payload.eventTag} to include ${payload.addedNames.join(", ")}`,
        }),
      ])
    );
    return true;
  }

  // Retroactive Full-Group Split Prompt: New Expenses Only
  if (data.startsWith(CB.MEM_RETRO_NO)) {
    const token = data.slice(CB.MEM_RETRO_NO.length);
    const pending = await actions.consumePendingAction(token, cq.from.id);
    if (!pending || pending.action_type !== "ADD_RETRO") {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `<i>Prompt expired or already handled.</i>`,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Expired", true);
      return true;
    }

    const payload = JSON.parse(pending.payload_json) as {
      eventTag: string;
      addedNames: string[];
    };
    const who = payload.addedNames.map((n) => `<code>${escapeHTML(n)}</code>`).join(", ");

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: [
        `<b>New Expenses Only</b> · <code>${escapeHTML(payload.eventTag)}</code>`,
        `Previous expenses kept unchanged. ${who} will be included in new expenses going forward.`,
      ].join("\n"),
      reply_markup: { inline_keyboard: [] },
    });
    await tg.answerCallbackQuery(cq.id, "Kept previous expenses unchanged");
    return true;
  }

  // Disconnect #Topic
  if (data.startsWith(CB.EVT_UNTRACK)) {
    const threadId = Number.parseInt(data.slice(CB.EVT_UNTRACK.length), 10);
    const evt = await events.getByThreadId(threadId);
    if (evt) await events.setStatus(evt.id, "ARCHIVED");
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: `<i>Disconnected. Wayfare will ignore this topic.</i>`,
      reply_markup: { inline_keyboard: [] },
    });
    await tg.answerCallbackQuery(cq.id, "Disconnected");
    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
    return true;
  }

  if (data === CB.OPT_OFF) {
    await users.setGlobalReminderOptIn(actor.id, false);
    await tg.answerCallbackQuery(cq.id, "Turned off all automated split nudges.", true);
    return true;
  }

  if (data === CB.OPT_ON) {
    await users.setGlobalReminderOptIn(actor.id, true);
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderRemindersSettingsCard({
        cadenceHours: ws.reminder_cadence_hours,
        splitNudgesOn: true,
        iouRemindersOn: ws.iou_reminders_enabled === 1,
        isPinnedInTopic: Boolean(ws.reminders_settings_message_id),
        notice: "Automated split nudges turned ON.",
      }),
      reply_markup: remindersSettingsKeyboard({
        cadenceHours: ws.reminder_cadence_hours,
        splitNudgesOn: true,
        iouRemindersOn: ws.iou_reminders_enabled === 1,
      }),
    });
    await tg.answerCallbackQuery(cq.id, "Reminders enabled");
    return true;
  }

  // Snooze an IOU or Manual reminder for 3 days (72h)
  if (data.startsWith(CB.REM_SNOOZE)) {
    const spec = data.slice(CB.REM_SNOOZE.length);
    if (spec.startsWith("I:")) {
      const iouId = spec.slice(2);
      const iou = await ious.getById(iouId);
      if (!iou || iou.status !== "OPEN") {
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          text: renderReminderResolvedCard({
            title: iou ? `${iou.person_label} (${iou.note})` : iouId,
            note: "Already settled or closed.",
          }),
          reply_markup: { inline_keyboard: [] },
        });
        await tg.answerCallbackQuery(cq.id, "Already closed");
        return true;
      }
      await ious.snoozeIou(iou.id, 72);
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderReminderSnoozedCard({
          title: `${iou.person_label} · ${iou.note}`,
          amountPaise: iouRemainingPaise(iou),
          snoozeDays: 3,
        }),
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Snoozed for 3 days");
      return true;
    }

    const remId = Number.parseInt(spec, 10);
    if (Number.isInteger(remId)) {
      const rem = await reminders.getById(remId);
      await reminders.snoozeReminder(remId, 72);
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderReminderSnoozedCard({
          title: rem?.title ?? "Reminder",
          amountPaise: rem?.amount_paise ?? 0,
          snoozeDays: 3,
        }),
        reply_markup: { inline_keyboard: [] },
      });
    }
    await tg.answerCallbackQuery(cq.id, "Snoozed for 3 days");
    return true;
  }

  // One-tap Mark Repaid directly from an IOU Collection Reminder card
  if (data.startsWith(CB.REM_IOU_PAID)) {
    const [remIdStr, iouId] = data.slice(CB.REM_IOU_PAID.length).split(":");
    const remId = Number.parseInt(remIdStr, 10);
    const res = iouId ? await ious.markSettledWithSnapshot(iouId) : null;
    if (Number.isInteger(remId)) {
      await reminders.clearReminder(remId);
    }
    if (iouId) {
      await reminders.clearByIouId(iouId);
    }
    if (!res) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderReminderResolvedCard({
          title: iouId || "IOU Reminder",
          note: "Already repaid or resolved.",
        }),
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Already repaid");
      return true;
    }

    const { settled, appliedPaise, snapshot } = res;
    const actions = new ActionsRepo(env.DB);
    const undoToken = await actions.stagePendingAction({
      actionType: "UNDO_IOU_REPAY",
      actorTelegramId: actor.telegram_id,
      payload: {
        personLabel: settled.person_label,
        appliedPaise,
        snapshots: [snapshot],
      },
      ttlSeconds: UNDO_TTL_SECONDS,
    });

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderReminderResolvedCard({
        title: `${settled.person_label} · ${settled.note}`,
        amountPaise: appliedPaise,
        note: "Marked repaid · Dashboard updated",
      }),
      reply_markup: { inline_keyboard: [] },
    });
    await tg.answerCallbackQuery(cq.id, "Marked repaid");
    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "IOU_REPAY",
          actorUserId: actor.id,
          actorLabel,
          refType: "IOU",
          refId: settled.id,
          details: `settled ${formatINR(appliedPaise)} from ${settled.person_label} via #Reminders`,
          undoAction: { code: "ACT", ref: undoToken },
        }),
      ])
    );
    return true;
  }

  // Resolve a manual or IOU reminder cleanly in place
  if (data.startsWith(CB.REM_CLEAR)) {
    const remId = Number.parseInt(data.slice(CB.REM_CLEAR.length), 10);
    if (Number.isInteger(remId)) {
      const rem = await reminders.getById(remId);
      await reminders.clearReminder(remId);
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderReminderResolvedCard({
          title: rem?.title ?? "Reminder",
          amountPaise: rem?.amount_paise ?? 0,
        }),
        reply_markup: { inline_keyboard: [] },
      });
    }
    await tg.answerCallbackQuery(cq.id, "Resolved");
    return true;
  }

  return false;
}
