// Long-Term Ledgers Callback & Interactive Prompt Handler
// Handles complete button-driven management menus: Overview, Create prompt, Detail view,
// Paginated History, Budget presets + Custom Budget prompt, Monthly toggle, CSV export,
// Safe Archive confirmation, Archived Ledgers list/detail, Restore, and Solo-Topic conversion.

import {
  CB,
  LEDGER_HISTORY_PAGE_SIZE,
  LEDGER_PROMPT_TTL_SECONDS,
  TOPIC_COLORS,
  UNDO_TTL_SECONDS,
} from "../../config/constants";
import { ActionsRepo } from "../../db/actions";
import { EventsRepo } from "../../db/events";
import { normalizeTrackerTag, TrackersRepo } from "../../db/trackers";
import { UsersRepo } from "../../db/users";
import { buildTrackerCsv } from "../../domain/csv";
import { displayHandle, formatINR, parseRupeesToPaise } from "../../domain/money";
import { logAuditEvent } from "../../services/audit";
import {
  refreshPinnedDashboard,
  refreshTrackerPinnedDashboard,
} from "../../services/dashboard";
import { parseLedgerBudgetInput } from "../../services/ledger-routing";
import { TelegramClient } from "../../services/telegram";
import {
  EventMirrorRecord,
  PendingActionRecord,
  UserRecord,
  WorkspaceConfig,
} from "../../types/domain";
import { Env } from "../../types/env";
import { TelegramCallbackQuery, TelegramMessage } from "../../types/telegram";
import {
  renderArchivedTrackerDetailCard,
  renderArchivedTrackersCard,
  renderCsvExportCaption,
  renderLedgerBudgetPromptCard,
  renderLedgerCreatePromptCard,
  renderTrackerArchiveConfirmCard,
  renderTrackerBudgetCard,
  renderTrackerCreatedCard,
  renderTrackerDashboardCard,
  renderTrackerDeleteConfirmCard,
  renderTrackerDeletedCard,
  renderTrackerDetachConfirmCard,
  renderTrackerDetachedCard,
  renderTrackerHistoryCard,
  renderTrackerManageCard,
  renderTrackersOverviewCard,
} from "../../ui/cards";
import { escapeHTML, istYearMonth } from "../../ui/html";
import {
  archivedTrackerDetailKeyboard,
  archivedTrackersKeyboard,
  ledgerPromptCancelKeyboard,
  trackerArchiveConfirmKeyboard,
  trackerBudgetKeyboard,
  trackerDashboardKeyboard,
  trackerDeleteConfirmKeyboard,
  trackerDetachConfirmKeyboard,
  trackerHistoryKeyboard,
  trackerManageKeyboard,
  trackersOverviewKeyboard,
} from "../../ui/keyboards";

interface LedgerCreatePromptPayload {
  chatId: string;
  threadId: number;
  promptMessageId: number | null;
}

interface LedgerBudgetPromptPayload {
  trackerId: number;
  chatId: string;
  threadId: number;
  promptMessageId: number | null;
}

export async function handleLedgerPromptTextReply(params: {
  msg: TelegramMessage;
  prompt: PendingActionRecord;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
}): Promise<Response> {
  const { msg, prompt, env, tg, ctx, ws } = params;
  const text = (msg.text || "").trim();
  const actions = new ActionsRepo(env.DB);
  const trackers = new TrackersRepo(env.DB);
  const users = new UsersRepo(env.DB);
  const actor = await users.syncUser(msg.from!);
  const actorLabel = displayHandle(actor.username, actor.first_name);
  const threadId = msg.message_thread_id;

  if (text.toLowerCase() === "cancel") {
    await actions.deletePendingAction(prompt.token);
    const payload = JSON.parse(prompt.payload_json) as { promptMessageId?: number | null };
    if (payload.promptMessageId) {
      await tg
        .deleteOrRedact(msg.chat.id, payload.promptMessageId, `<i>Cancelled.</i>`)
        .catch(() => undefined);
    }
    return new Response("OK");
  }

  // A. Create New Long-Term Ledger reply
  if (prompt.action_type === "LEDGER_CREATE_PROMPT") {
    const payload = JSON.parse(prompt.payload_json) as LedgerCreatePromptPayload;
    const parts = text.split(/\s+/).filter(Boolean);
    let budgetPaise = 0;
    let nameParts = parts;
    if (parts.length >= 2) {
      const maybeBudget = parseRupeesToPaise(parts[parts.length - 1]);
      if (maybeBudget > 0) {
        budgetPaise = maybeBudget;
        nameParts = parts.slice(0, -1);
      }
    }

    const rawName = nameParts.join(" ").replace(/^#+/, "").trim();
    if (!rawName || !/[a-zA-Z0-9]/.test(rawName)) {
      if (payload.promptMessageId) {
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: payload.promptMessageId,
          text: renderLedgerCreatePromptCard("Please enter a valid ledger name (e.g. Doctor or Advocate 50000)."),
          reply_markup: ledgerPromptCancelKeyboard(prompt.token),
        });
      }
      return new Response("OK");
    }

    const consumed = await actions.consumePendingAction(prompt.token, msg.from!.id);
    if (!consumed) return new Response("OK");

    const { tag } = normalizeTrackerTag(rawName);
    const existing = await trackers.getByTag(tag, true);
    let soloThreadId: number | null = existing?.thread_id ?? null;
    if (!soloThreadId && ws.supergroup_id) {
      const topicRes = await tg
        .createForumTopic(ws.supergroup_id, tag, TOPIC_COLORS.GREEN)
        .catch(() => null);
      if (topicRes?.ok && topicRes.result?.message_thread_id) {
        soloThreadId = topicRes.result.message_thread_id;
      }
    }

    const created = await trackers.create({
      name: rawName,
      tag,
      threadId: soloThreadId,
      targetBudgetPaise: budgetPaise,
    });

    const cardText = renderTrackerCreatedCard({
      tracker: created,
      hasSoloTopic: Boolean(created.thread_id),
    });
    const markup = trackerDashboardKeyboard(created, true);

    if (payload.promptMessageId) {
      const edited = await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: payload.promptMessageId,
        text: cardText,
        reply_markup: markup,
      });
      if (!edited.ok) {
        await tg.sendMessage({
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: cardText,
          reply_markup: markup,
          silent: true,
        });
      }
    } else {
      await tg.sendMessage({
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: cardText,
        reply_markup: markup,
        silent: true,
      });
    }

    ctx.waitUntil(
      Promise.all([
        created.thread_id
          ? refreshTrackerPinnedDashboard(env, tg, ws, created.id, { forceRepin: true })
          : Promise.resolve(),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TRACKER_CREATE",
          actorUserId: actor.id,
          actorLabel,
          refType: "TRACKER",
          refId: String(created.id),
          details: `created long-term ledger ${created.tag}${budgetPaise > 0 ? ` (budget ${formatINR(budgetPaise)})` : ""}`,
        }),
      ])
    );

    return new Response("OK");
  }

  // B. Custom Budget reply
  if (prompt.action_type === "LEDGER_BUDGET_PROMPT") {
    const payload = JSON.parse(prompt.payload_json) as LedgerBudgetPromptPayload;
    const summary = await trackers.getSummary(payload.trackerId, istYearMonth());
    if (!summary) {
      await actions.deletePendingAction(prompt.token);
      return new Response("OK");
    }

    const parsed = parseLedgerBudgetInput(text, summary.tracker.target_budget_paise);
    if (!parsed.ok) {
      if (payload.promptMessageId) {
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: payload.promptMessageId,
          text: renderLedgerBudgetPromptCard(
            summary.tracker,
            summary.totalPaise,
            "Enter a valid amount like 35000, +5000, -2000, or 0 to remove."
          ),
          reply_markup: ledgerPromptCancelKeyboard(prompt.token),
        });
      }
      return new Response("OK");
    }

    const consumed = await actions.consumePendingAction(prompt.token, msg.from!.id);
    if (!consumed) return new Response("OK");

    const prevBudgetPaise = summary.tracker.target_budget_paise;
    const updated = await trackers.setBudget(summary.tracker.id, parsed.nextBudgetPaise);
    const updatedSummary = updated ? await trackers.getSummary(updated.id, istYearMonth()) : null;
    if (updated && updatedSummary) {
      const undoToken = await actions.stagePendingAction({
        actionType: "AUDIT_UNDO",
        actorTelegramId: actor.telegram_id,
        payload: {
          kind: "TRACKER_BUDGET",
          trackerId: updated.id,
          prevBudgetPaise,
        },
        ttlSeconds: UNDO_TTL_SECONDS,
      });
      const notice =
        parsed.nextBudgetPaise > 0
          ? `Budget updated to ${formatINR(parsed.nextBudgetPaise)}.`
          : "Budget removed — tracking uncapped all-time spend.";
      const cardText = renderTrackerBudgetCard(updatedSummary, notice);
      const markup = trackerBudgetKeyboard(updated);

      if (payload.promptMessageId) {
        const edited = await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: payload.promptMessageId,
          text: cardText,
          reply_markup: markup,
        });
        if (!edited.ok) {
          await tg.sendMessage({
            chat_id: msg.chat.id,
            message_thread_id: threadId,
            text: cardText,
            reply_markup: markup,
            silent: true,
          });
        }
      } else {
        await tg.sendMessage({
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: cardText,
          reply_markup: markup,
          silent: true,
        });
      }

      ctx.waitUntil(
        Promise.all([
          updated.thread_id
            ? refreshTrackerPinnedDashboard(env, tg, ws, updated.id)
            : Promise.resolve(),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "TRACKER_BUDGET",
            actorUserId: actor.id,
            actorLabel,
            refType: "TRACKER",
            refId: String(updated.id),
            details: `updated ${updated.tag} budget to ${parsed.nextBudgetPaise > 0 ? formatINR(parsed.nextBudgetPaise) : "uncapped"}`,
            undoAction: { code: "ACT", ref: undoToken },
          }),
        ])
      );
    }

    return new Response("OK");
  }

  return new Response("OK");
}

export async function handleTrackerCallbacks(params: {
  cq: TelegramCallbackQuery;
  data: string;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  actor: UserRecord;
  actorLabel: string;
  ownerActor: boolean;
  activeMirror: EventMirrorRecord | null;
}): Promise<boolean> {
  const { cq, data, env, tg, ctx, ws, actor, actorLabel, ownerActor } = params;
  const isTrackerCallback = data.startsWith("tk:") || data.startsWith(CB.EVT_AS_TRACKER);
  if (!isTrackerCallback) return false;

  if (!ownerActor) {
    await tg.answerCallbackQuery(cq.id, "Long-Term Ledgers are Owner-only.", true);
    return true;
  }

  const msg = cq.message;
  const trackers = new TrackersRepo(env.DB);
  const actions = new ActionsRepo(env.DB);

  // 0. Non-responsive history page indicator
  if (data === CB.TRK_HIST_NOOP) {
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 1. Convert a newly created #Topic from Event -> Solo Long-Term Ledger
  if (data.startsWith(CB.EVT_AS_TRACKER)) {
    const threadId = Number.parseInt(data.slice(CB.EVT_AS_TRACKER.length), 10);
    if (!Number.isInteger(threadId) || !msg) {
      await tg.answerCallbackQuery(cq.id, "Invalid topic.", true);
      return true;
    }

    const events = new EventsRepo(env.DB);
    const evt = await events.getByThreadId(threadId);
    const rawName = evt?.name || evt?.tag || `#Ledger${threadId}`;
    const rawTag = evt?.tag || rawName;
    const budgetPaise = evt?.target_budget_paise ?? 0;

    if (evt) {
      if (evt.dashboard_message_id && ws.supergroup_id) {
        await tg.deleteMessage(ws.supergroup_id, evt.dashboard_message_id).catch(() => undefined);
      }
      await events.setStatus(evt.id, "ARCHIVED");
    }

    const tracker = await trackers.create({
      name: rawName.replace(/^#+/, ""),
      tag: rawTag,
      threadId,
      targetBudgetPaise: budgetPaise,
    });

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderTrackerCreatedCard({ tracker, hasSoloTopic: true }),
      reply_markup: { inline_keyboard: [] },
    });

    ctx.waitUntil(
      Promise.all([
        refreshTrackerPinnedDashboard(env, tg, ws, tracker.id, {
          repostFresh: true,
          forceRepin: true,
        }),
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TRACKER_CREATE",
          actorUserId: actor.id,
          actorLabel,
          refType: "TRACKER",
          refId: String(tracker.id),
          details: `converted topic ${tracker.tag} into a Long-Term Ledger`,
        }),
      ])
    );

    await tg.answerCallbackQuery(cq.id, `Switched ${tracker.tag} to Long-Term Ledger`);
    return true;
  }

  // 2. Open / Refresh Long-Term Ledgers Overview
  if (data === CB.TRK_LIST) {
    const [list, archivedCount] = await Promise.all([
      trackers.listActive(),
      trackers.countArchived(),
    ]);
    const text = renderTrackersOverviewCard(list, archivedCount);
    const markup = trackersOverviewKeyboard(list, archivedCount);
    if (msg) {
      const fromPinnedDashboard =
        msg.message_id === ws.dashboard_message_id ||
        msg.message_id === ws.dm_dashboard_message_id ||
        (msg.text || "").includes("Live Dashboard") ||
        (msg.text || "").includes("Left to Spend");
      if (fromPinnedDashboard) {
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
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 3. Start Interactive Create Ledger Prompt (➕ New Ledger)
  if (data === CB.TRK_NEW) {
    if (!msg) {
      await tg.answerCallbackQuery(cq.id);
      return true;
    }
    const chatId = String(msg.chat.id);
    const slotThreadId = msg.message_thread_id ?? 0;
    await actions.clearLedgerPromptsForSlot(chatId, slotThreadId, cq.from.id);

    const sent = await tg.sendMessage({
      chat_id: msg.chat.id,
      message_thread_id: msg.message_thread_id,
      text: renderLedgerCreatePromptCard(),
      silent: true,
    });
    const promptMsgId = sent.ok && sent.result?.message_id ? sent.result.message_id : null;

    const token = await actions.stagePendingAction({
      actionType: "LEDGER_CREATE_PROMPT",
      actorTelegramId: cq.from.id,
      payload: {
        chatId,
        threadId: slotThreadId,
        promptMessageId: promptMsgId,
      } satisfies LedgerCreatePromptPayload,
      ttlSeconds: LEDGER_PROMPT_TTL_SECONDS,
    });

    if (promptMsgId) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: promptMsgId,
        reply_markup: ledgerPromptCancelKeyboard(token),
      });
    }
    await tg.answerCallbackQuery(cq.id, "Send the new ledger name");
    return true;
  }

  // 4. Cancel Active Create / Budget Prompt
  if (data.startsWith(CB.TRK_PROMPT_CANCEL)) {
    const token = data.slice(CB.TRK_PROMPT_CANCEL.length);
    await actions.deletePendingAction(token);
    if (msg) {
      await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Cancelled.</i>`);
    }
    await tg.answerCallbackQuery(cq.id, "Cancelled");
    return true;
  }

  // 5. View Single Active Ledger Detail Card (in place)
  if (data.startsWith(CB.TRK_VIEW)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_VIEW.length), 10);
    const summary = Number.isInteger(trackerId)
      ? await trackers.getSummary(trackerId, istYearMonth())
      : null;
    if (!summary) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    const isPinnedSelf =
      Boolean(msg && ws.supergroup_id) &&
      String(msg!.chat.id) === ws.supergroup_id &&
      msg!.message_id === summary.tracker.dashboard_message_id;

    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderTrackerDashboardCard(summary),
        reply_markup: trackerDashboardKeyboard(summary.tracker, !isPinnedSelf),
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 6. Refresh Ledger Dashboard Card
  if (data.startsWith(CB.TRK_REF)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_REF.length), 10);
    const summary = Number.isInteger(trackerId)
      ? await trackers.getSummary(trackerId, istYearMonth())
      : null;
    if (!summary) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    const isPinnedSelf =
      Boolean(msg && ws.supergroup_id) &&
      String(msg!.chat.id) === ws.supergroup_id &&
      msg!.message_id === summary.tracker.dashboard_message_id;

    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderTrackerDashboardCard(summary),
        reply_markup: trackerDashboardKeyboard(summary.tracker, !isPinnedSelf),
      });
    }
    if (!isPinnedSelf && summary.tracker.thread_id) {
      ctx.waitUntil(refreshTrackerPinnedDashboard(env, tg, ws, trackerId));
    }
    await tg.answerCallbackQuery(cq.id, "Refreshed");
    return true;
  }

  // 7. Paginated Lifetime History (📜 History)
  if (data.startsWith(CB.TRK_HIST)) {
    const rest = data.slice(CB.TRK_HIST.length);
    const [idStr, pageStr] = rest.split(":");
    const trackerId = Number.parseInt(idStr || "", 10);
    const page = Number.parseInt(pageStr || "1", 10) || 1;
    const history = Number.isInteger(trackerId)
      ? await trackers.listHistoryPage(trackerId, page, LEDGER_HISTORY_PAGE_SIZE)
      : null;
    if (!history || !msg) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    const isPinnedSelf =
      Boolean(ws.supergroup_id) &&
      String(msg.chat.id) === ws.supergroup_id &&
      msg.message_id === history.tracker.dashboard_message_id;

    const text = renderTrackerHistoryCard(history);
    const markup = trackerHistoryKeyboard({
      trackerId: history.tracker.id,
      page: history.page,
      totalPages: history.totalPages,
    });

    if (isPinnedSelf) {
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

  // 8. Budget Management Sub-Menu (💸 Budget)
  if (data.startsWith(CB.TRK_BUDGET_OPEN)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_BUDGET_OPEN.length), 10);
    const summary = Number.isInteger(trackerId)
      ? await trackers.getSummary(trackerId, istYearMonth())
      : null;
    if (!summary || !msg) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    const isPinnedSelf =
      Boolean(ws.supergroup_id) &&
      String(msg.chat.id) === ws.supergroup_id &&
      msg.message_id === summary.tracker.dashboard_message_id;

    const text = renderTrackerBudgetCard(summary);
    const markup = trackerBudgetKeyboard(summary.tracker);

    if (isPinnedSelf) {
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

  // 9. Apply Quick Budget Preset or Clear Budget
  if (data.startsWith(CB.TRK_BUDGET_SET)) {
    const rest = data.slice(CB.TRK_BUDGET_SET.length);
    const [idStr, paiseStr] = rest.split(":");
    const trackerId = Number.parseInt(idStr || "", 10);
    const budgetPaise = Number.parseInt(paiseStr || "", 10);
    if (!Number.isInteger(trackerId) || !Number.isInteger(budgetPaise) || budgetPaise < 0) {
      await tg.answerCallbackQuery(cq.id, "Invalid budget.", true);
      return true;
    }

    const existingBefore = await trackers.getById(trackerId, true);
    const prevBudgetPaise = existingBefore?.target_budget_paise ?? 0;
    const updated = await trackers.setBudget(trackerId, budgetPaise);
    const summary = updated ? await trackers.getSummary(updated.id, istYearMonth()) : null;
    if (!updated || !summary) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }

    const undoToken = await actions.stagePendingAction({
      actionType: "AUDIT_UNDO",
      actorTelegramId: actor.telegram_id,
      payload: {
        kind: "TRACKER_BUDGET",
        trackerId: updated.id,
        prevBudgetPaise,
      },
      ttlSeconds: UNDO_TTL_SECONDS,
    });

    const notice =
      budgetPaise > 0
        ? `Budget set to ${formatINR(budgetPaise)}.`
        : "Budget removed — tracking uncapped all-time spend.";
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderTrackerBudgetCard(summary, notice),
        reply_markup: trackerBudgetKeyboard(updated),
      });
    }

    ctx.waitUntil(
      Promise.all([
        updated.thread_id
          ? refreshTrackerPinnedDashboard(env, tg, ws, updated.id)
          : Promise.resolve(),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TRACKER_BUDGET",
          actorUserId: actor.id,
          actorLabel,
          refType: "TRACKER",
          refId: String(updated.id),
          details: `updated ${updated.tag} budget to ${budgetPaise > 0 ? formatINR(budgetPaise) : "uncapped"}`,
          undoAction: { code: "ACT", ref: undoToken },
        }),
      ])
    );

    await tg.answerCallbackQuery(
      cq.id,
      budgetPaise > 0 ? `Budget set to ${formatINR(budgetPaise)}` : "Budget removed"
    );
    return true;
  }

  // 10. Start Custom Budget Reply Prompt (✏️ Custom Amount)
  if (data.startsWith(CB.TRK_BUDGET_CUSTOM)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_BUDGET_CUSTOM.length), 10);
    const summary = Number.isInteger(trackerId)
      ? await trackers.getSummary(trackerId, istYearMonth())
      : null;
    if (!summary || !msg) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    const chatId = String(msg.chat.id);
    const slotThreadId = msg.message_thread_id ?? 0;
    await actions.clearLedgerPromptsForSlot(chatId, slotThreadId, cq.from.id);

    const sent = await tg.sendMessage({
      chat_id: msg.chat.id,
      message_thread_id: msg.message_thread_id,
      text: renderLedgerBudgetPromptCard(summary.tracker, summary.totalPaise),
      silent: true,
    });
    const promptMsgId = sent.ok && sent.result?.message_id ? sent.result.message_id : null;

    const token = await actions.stagePendingAction({
      actionType: "LEDGER_BUDGET_PROMPT",
      actorTelegramId: cq.from.id,
      payload: {
        trackerId: summary.tracker.id,
        chatId,
        threadId: slotThreadId,
        promptMessageId: promptMsgId,
      } satisfies LedgerBudgetPromptPayload,
      ttlSeconds: LEDGER_PROMPT_TTL_SECONDS,
    });

    if (promptMsgId) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: promptMsgId,
        reply_markup: ledgerPromptCancelKeyboard(token),
      });
    }
    await tg.answerCallbackQuery(cq.id, "Send the custom budget amount");
    return true;
  }

  // 11. Toggle Include in Monthly Ledger (ON <-> OFF)
  if (data.startsWith(CB.TRK_MONTHLY)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_MONTHLY.length), 10);
    const updated = Number.isInteger(trackerId)
      ? await trackers.toggleIncludeInMonthly(trackerId)
      : null;
    if (!updated) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    const summary = await trackers.getSummary(updated.id, istYearMonth());
    const isPinnedSelf =
      Boolean(msg && ws.supergroup_id) &&
      String(msg!.chat.id) === ws.supergroup_id &&
      msg!.message_id === updated.dashboard_message_id;

    if (msg && summary) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderTrackerDashboardCard(summary),
        reply_markup: trackerDashboardKeyboard(updated, !isPinnedSelf),
      });
    }

    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        !isPinnedSelf && updated.thread_id
          ? refreshTrackerPinnedDashboard(env, tg, ws, updated.id)
          : Promise.resolve(),
      ])
    );

    await tg.answerCallbackQuery(
      cq.id,
      updated.include_in_monthly === 1 ? "Included in Monthly Ledger" : "Tracked Separately"
    );
    return true;
  }

  // 12. Export Long-Term Ledger CSV
  if (data.startsWith(CB.TRK_CSV)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_CSV.length), 10);
    const tracker = Number.isInteger(trackerId) ? await trackers.getById(trackerId, true) : null;
    if (!tracker || !msg) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    const rows = await trackers.exportRows(tracker.id);
    const totalPaise = rows.reduce((sum, r) => sum + r.amount_paise, 0);
    const slug = tracker.tag.replace(/^#+/, "").toLowerCase() || "ledger";
    await tg.sendTextFile({
      chat_id: msg.chat.id,
      message_thread_id: msg.message_thread_id,
      filename: `wayfare-ledger-${slug}.csv`,
      content: buildTrackerCsv(tracker.tag, rows),
      caption: renderCsvExportCaption({
        label: tracker.tag,
        scope: "Long-Term Ledger",
        rowCount: rows.length,
        rowUnit: rows.length === 1 ? "entry" : "entries",
        totalPaise,
      }),
      silent: true,
    });
    await tg.answerCallbackQuery(cq.id, "CSV exported");
    return true;
  }

  // 13. Safe Archive Confirmation Prompt (🗄️ Archive)
  if (data.startsWith(CB.TRK_ARCH_CONFIRM)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_ARCH_CONFIRM.length), 10);
    const summary = Number.isInteger(trackerId)
      ? await trackers.getSummary(trackerId, istYearMonth())
      : null;
    if (!summary || !msg) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    const isPinnedSelf =
      Boolean(ws.supergroup_id) &&
      String(msg.chat.id) === ws.supergroup_id &&
      msg.message_id === summary.tracker.dashboard_message_id;

    const text = renderTrackerArchiveConfirmCard(summary);
    const markup = trackerArchiveConfirmKeyboard(summary.tracker.id);

    if (isPinnedSelf) {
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

  // 14. Execute Archive Long-Term Ledger
  if (data.startsWith(CB.TRK_ARCHIVE)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_ARCHIVE.length), 10);
    const tracker = Number.isInteger(trackerId) ? await trackers.getById(trackerId) : null;
    if (!tracker) {
      await tg.answerCallbackQuery(cq.id, "Already archived.", true);
      return true;
    }
    await trackers.setStatus(tracker.id, "ARCHIVED");
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `<b>🗄️ Long-Term Ledger Archived</b> · <code>${escapeHTML(tracker.tag)}</code>\n<i>History remains preserved in your database. Restore anytime below or under Archived Ledgers.</i>`,
        reply_markup: archivedTrackerDetailKeyboard(tracker.id),
      });
    }
    ctx.waitUntil(
      logAuditEvent({
        env,
        tg,
        ws,
        action: "TRACKER_ARCHIVE",
        actorUserId: actor.id,
        actorLabel,
        refType: "TRACKER",
        refId: String(tracker.id),
        details: `archived long-term ledger ${tracker.tag}`,
      })
    );
    await tg.answerCallbackQuery(cq.id, "Ledger archived");
    return true;
  }

  // 15. Open Archived Ledgers Overview (🗄️ Archived)
  if (data === CB.TRK_ARCH_LIST) {
    const archived = await trackers.listArchived();
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderArchivedTrackersCard(archived),
        reply_markup: archivedTrackersKeyboard(archived),
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 16. View Single Archived Ledger Detail
  if (data.startsWith(CB.TRK_ARCH_VIEW)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_ARCH_VIEW.length), 10);
    const summary = Number.isInteger(trackerId)
      ? await trackers.getSummary(trackerId, istYearMonth())
      : null;
    if (!summary || !msg) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderArchivedTrackerDetailCard(summary),
      reply_markup: archivedTrackerDetailKeyboard(summary.tracker.id),
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 17. Restore Archived Ledger to ACTIVE (♻️ Restore Ledger)
  if (data.startsWith(CB.TRK_RESTORE)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_RESTORE.length), 10);
    const tracker = Number.isInteger(trackerId) ? await trackers.getById(trackerId, true) : null;
    if (!tracker) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    await trackers.setStatus(tracker.id, "ACTIVE");
    const summary = await trackers.getSummary(tracker.id, istYearMonth());
    if (msg && summary) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderTrackerDashboardCard(summary),
        reply_markup: trackerDashboardKeyboard(summary.tracker, true),
      });
    }
    ctx.waitUntil(
      Promise.all([
        tracker.thread_id
          ? refreshTrackerPinnedDashboard(env, tg, ws, tracker.id)
          : Promise.resolve(),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TRACKER_RESTORE",
          actorUserId: actor.id,
          actorLabel,
          refType: "TRACKER",
          refId: String(tracker.id),
          details: `restored long-term ledger ${tracker.tag}`,
        }),
      ])
    );
    await tg.answerCallbackQuery(cq.id, `Restored ${tracker.tag}`);
    return true;
  }

  // 18. Manage Ledger Sub-Menu (Archive / Soft Detach / Delete)
  if (data.startsWith(CB.TRK_MANAGE)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_MANAGE.length), 10);
    const summary = Number.isInteger(trackerId)
      ? await trackers.getSummary(trackerId, istYearMonth())
      : null;
    if (!summary || !msg) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    const isPinnedSelf =
      Boolean(ws.supergroup_id) &&
      String(msg.chat.id) === ws.supergroup_id &&
      msg.message_id === summary.tracker.dashboard_message_id;

    const text = renderTrackerManageCard(summary);
    const markup = trackerManageKeyboard(summary.tracker.id);
    if (isPinnedSelf) {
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

  // 19. Soft Detach Confirmation Prompt
  if (data.startsWith(CB.TRK_DETACH_CONFIRM)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_DETACH_CONFIRM.length), 10);
    const summary = Number.isInteger(trackerId)
      ? await trackers.getSummary(trackerId, istYearMonth())
      : null;
    if (!summary || !msg) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderTrackerDetachConfirmCard(summary),
      reply_markup: trackerDetachConfirmKeyboard(summary.tracker.id),
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 20. Execute Soft Detach (Keep entries as Personal + Archive Ledger)
  if (data.startsWith(CB.TRK_DETACH)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_DETACH.length), 10);
    const detached = Number.isInteger(trackerId) ? await trackers.softDetach(trackerId) : null;
    if (!detached) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }

    const undoToken = await actions.stagePendingAction({
      actionType: "AUDIT_UNDO",
      actorTelegramId: actor.telegram_id,
      payload: {
        kind: "TRACKER_DETACH",
        trackerId: detached.tracker.id,
        detachedTxIds: detached.detachedTxIds,
        previousThreadId: detached.previousThreadId,
      },
      ttlSeconds: UNDO_TTL_SECONDS,
    });

    const [list, archivedCount] = await Promise.all([
      trackers.listActive(),
      trackers.countArchived(),
    ]);
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderTrackerDetachedCard({
          tag: detached.tracker.tag,
          detachedCount: detached.detachedTxIds.length,
          detachedTotalPaise: detached.detachedTotalPaise,
        }),
        reply_markup: trackersOverviewKeyboard(list, archivedCount),
      });
    }

    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TRACKER_DETACH",
          actorUserId: actor.id,
          actorLabel,
          refType: "TRACKER",
          refId: String(detached.tracker.id),
          details: `soft-detached ${detached.tracker.tag} (${detached.detachedTxIds.length} entries kept as Personal)`,
          undoAction: { code: "ACT", ref: undoToken },
        }),
      ])
    );

    await tg.answerCallbackQuery(
      cq.id,
      `Detached ${detached.detachedTxIds.length} entries to Personal`
    );
    return true;
  }

  // 21. Delete Ledger Confirmation Prompt (Detach & Delete vs Delete All)
  if (data.startsWith(CB.TRK_DEL_CONFIRM)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_DEL_CONFIRM.length), 10);
    const summary = Number.isInteger(trackerId)
      ? await trackers.getSummary(trackerId, istYearMonth())
      : null;
    if (!summary || !msg) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderTrackerDeleteConfirmCard(summary),
      reply_markup: trackerDeleteConfirmKeyboard(summary.tracker.id),
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 22. Execute Delete Ledger (Detach Entries & Delete vs Delete Ledger & Entries)
  if (data.startsWith(CB.TRK_DEL_KEEP) || data.startsWith(CB.TRK_DEL_ALL)) {
    const isDeleteAll = data.startsWith(CB.TRK_DEL_ALL);
    const prefix = isDeleteAll ? CB.TRK_DEL_ALL : CB.TRK_DEL_KEEP;
    const trackerId = Number.parseInt(data.slice(prefix.length), 10);
    const mode = isDeleteAll ? "DELETE_ENTRIES" : "KEEP_ENTRIES";
    const result = Number.isInteger(trackerId)
      ? await trackers.deleteLedger(trackerId, mode)
      : null;
    if (!result) {
      await tg.answerCallbackQuery(cq.id, "Ledger already deleted.", true);
      return true;
    }

    const [list, archivedCount] = await Promise.all([
      trackers.listActive(),
      trackers.countArchived(),
    ]);
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderTrackerDeletedCard({
          tag: result.tracker.tag,
          mode,
          affectedCount: result.affectedCount,
          affectedTotalPaise: result.affectedTotalPaise,
        }),
        reply_markup: trackersOverviewKeyboard(list, archivedCount),
      });
    }

    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TRACKER_DELETE",
          actorUserId: actor.id,
          actorLabel,
          refType: "TRACKER",
          refId: String(result.tracker.id),
          details:
            mode === "KEEP_ENTRIES"
              ? `deleted ledger ${result.tracker.tag} (${result.affectedCount} entries kept as Personal)`
              : `deleted ledger ${result.tracker.tag} & ${result.affectedCount} entries`,
          undoAction: null,
        }),
      ])
    );

    await tg.answerCallbackQuery(cq.id, `Deleted ${result.tracker.tag}`);
    return true;
  }

  return false;
}
