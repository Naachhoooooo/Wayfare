import { syncTelegramCommandMenu } from "../../config/commands";
import { CB } from "../../config/constants";
import { ActionsRepo } from "../../db/actions";
import { BudgetsRepo } from "../../db/budgets";
import { EventsRepo } from "../../db/events";
import { IousRepo } from "../../db/ious";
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
import { TelegramClient } from "../../services/telegram";
import { Env } from "../../types/env";
import { Category, UserRecord, WorkspaceConfig } from "../../types/domain";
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
  renderTopicOnboardingCard,
  renderWipedEventCard,
} from "../../ui/cards";
import {
  escapeHTML,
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

  // Dashboard / Repayment shortcut to Owed to You list
  if (data === CB.DASH_OWED) {
    const openIous = await ious.listOpen();
    const { markup, page, totalPages } = owedPickerKeyboard({ ious: openIous, page: 1 });
    await tg.sendMessage({
      chat_id: msg.chat.id,
      message_thread_id: msg.message_thread_id,
      text: renderOwedListCard({ ious: openIous, page, totalPages }),
      ...(openIous.length > 0 ? { reply_markup: markup } : {}),
      silent: true,
    });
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

  // Linked Chat Config Panel — Toggle Automated Split Nudges
  if (data === CB.CFG_NUDGE) {
    if (!ws.supergroup_id) {
      await tg.answerCallbackQuery(cq.id, "No linked workspace chat yet.", true);
      return true;
    }
    const nextOn = actor.reminder_opt_in !== 1;
    await users.setGlobalReminderOptIn(actor.id, nextOn);
    const updatedActor: UserRecord = { ...actor, reminder_opt_in: nextOn ? 1 : 0 };
    const panel = await buildConfigPanelView({
      tg,
      ws,
      actor: updatedActor,
      notice: nextOn ? "Automated split nudges turned ON." : "Automated split nudges turned OFF.",
    });
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: panel.text,
      reply_markup: panel.replyMarkup,
    });
    await tg.answerCallbackQuery(cq.id, nextOn ? "Split nudges ON" : "Split nudges OFF");
    return true;
  }

  // Linked Chat Config Panel — Sync Telegram / Command Menu
  if (data === CB.CFG_SYNC_MENU) {
    if (!ws.supergroup_id) {
      await tg.answerCallbackQuery(cq.id, "No linked workspace chat yet.", true);
      return true;
    }
    const synced = await syncTelegramCommandMenu(tg, ws.supergroup_id).catch(() => false);
    const panel = await buildConfigPanelView({
      tg,
      ws,
      actor,
      notice: synced ? "Telegram / command menu synced." : "Could not sync menu — please retry.",
    });
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: panel.text,
      reply_markup: panel.replyMarkup,
    });
    await tg.answerCallbackQuery(cq.id, synced ? "Command menu synced" : "Sync failed");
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
        payload.label === "Monthly Pocket" ? payload.prevPocketPaise : payload.prevSpendCapPaise;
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
    await refreshPinnedDashboard(env, tg, ws);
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
      title: isToday ? "Today's Spend" : isWeek ? "Last 7 Days" : "Monthly Personal Spend",
      subtitle: isToday
        ? formatDisplayDate(today)
        : isWeek
          ? `${startDate.slice(5)} – ${endDate.slice(5)}`
          : formatYearMonthShort(ym),
      totalPaise,
      entries,
    });
    if (data === CB.DASH_MONTH) {
      await tg.sendMessage({
        chat_id: msg.chat.id,
        message_thread_id: ws.topic_personal ?? msg.message_thread_id,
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
    await tg.answerCallbackQuery(cq.id);
    await tg.sendMessage({
      chat_id: msg.chat.id,
      message_thread_id: msg.message_thread_id,
      text: renderActiveEventsCard(active),
      reply_markup: active.length > 0 ? activeEventsKeyboard(active) : undefined,
      silent: true,
    });
    return true;
  }

  // Two-Tier /help Quick-Start <-> Expandable Full Command Guide (simple 1-step toggle)
  if (data === CB.OPEN_HELP) {
    const fromFullGuide = (msg.text || "").includes("Full Command Guide");
    if (fromFullGuide) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderHelpQuickCard(),
        reply_markup: helpQuickKeyboard(),
      });
    } else {
      await tg.sendMessage({
        chat_id: msg.chat.id,
        message_thread_id: msg.message_thread_id,
        text: renderHelpQuickCard(),
        reply_markup: helpQuickKeyboard(),
        silent: true,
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
      message_thread_id: ws.topic_personal ?? msg.message_thread_id,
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
    if (!Number.isInteger(threadId) || !Number.isSafeInteger(budgetPaise) || budgetPaise <= 0) return true;
    const evt = await events.getByThreadId(threadId);
    if (!evt) return true;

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
      text: `<b>Reminder Preferences</b>\nAutomated split nudges are now <b>ON</b>.`,
      reply_markup: { inline_keyboard: [] },
    });
    await tg.answerCallbackQuery(cq.id, "Reminders enabled");
    return true;
  }

  if (data.startsWith(CB.REM_CLEAR)) {
    const remId = Number.parseInt(data.slice(CB.REM_CLEAR.length), 10);
    if (Number.isInteger(remId)) {
      await reminders.clearReminder(remId);
      await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<b>Reminder Resolved</b>`);
    }
    await tg.answerCallbackQuery(cq.id, "Resolved");
    return true;
  }

  return false;
}
