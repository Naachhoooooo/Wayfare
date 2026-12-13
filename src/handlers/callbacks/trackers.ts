// Long-History Personal Trackers Callback Handler
// Handles tracker overview, detail view, monthly-ledger toggle, lifetime CSV export, archive,
// and 1-tap conversion of a new #Topic from Group Event into a Solo Personal Tracker.

import { CB } from "../../config/constants";
import { EventsRepo } from "../../db/events";
import { TrackersRepo } from "../../db/trackers";
import { buildTrackerCsv } from "../../domain/csv";
import { logAuditEvent } from "../../services/audit";
import {
  refreshPinnedDashboard,
  refreshTrackerPinnedDashboard,
} from "../../services/dashboard";
import { TelegramClient } from "../../services/telegram";
import {
  EventMirrorRecord,
  UserRecord,
  WorkspaceConfig,
} from "../../types/domain";
import { Env } from "../../types/env";
import { TelegramCallbackQuery } from "../../types/telegram";
import {
  renderCsvExportCaption,
  renderTrackerCreatedCard,
  renderTrackerDashboardCard,
  renderTrackersOverviewCard,
} from "../../ui/cards";
import { escapeHTML, istYearMonth } from "../../ui/html";
import {
  trackerDashboardKeyboard,
  trackersOverviewKeyboard,
} from "../../ui/keyboards";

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

  // 1. Convert a newly created #Topic from Event -> Solo Personal Tracker
  if (data.startsWith(CB.EVT_AS_TRACKER)) {
    const threadId = Number.parseInt(data.slice(CB.EVT_AS_TRACKER.length), 10);
    if (!Number.isInteger(threadId) || !msg) {
      await tg.answerCallbackQuery(cq.id, "Invalid topic.", true);
      return true;
    }

    const events = new EventsRepo(env.DB);
    const evt = await events.getByThreadId(threadId);
    const rawName = evt?.name || evt?.tag || `#Tracker${threadId}`;
    const rawTag = evt?.tag || rawName;
    const budgetPaise = evt?.target_budget_paise ?? 0;

    if (evt) {
      // Delete the auto-pinned Event Status message if present so the topic stays spotless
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
    const list = await trackers.listActive();
    const text = renderTrackersOverviewCard(list);
    const markup = list.length > 0 ? trackersOverviewKeyboard(list) : undefined;
    if (msg) {
      const fromDashboardOrStart =
        msg.message_id === ws.dashboard_message_id ||
        msg.message_id === ws.dm_dashboard_message_id ||
        (msg.text || "").includes("Wayfare") ||
        (msg.text || "").includes("Live Dashboard") ||
        (msg.text || "").includes("Personal Ledger") ||
        (msg.text || "").includes("Monthly Ledger") ||
        (msg.text || "").includes("Left to Spend");
      if (fromDashboardOrStart) {
        await tg.sendMessage({
          chat_id: msg.chat.id,
          message_thread_id: msg.message_thread_id,
          text,
          ...(markup ? { reply_markup: markup } : {}),
          silent: true,
        });
      } else {
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          text,
          ...(markup ? { reply_markup: markup } : {}),
        });
      }
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 3. View Single Tracker Detail Card (in place from overview)
  if (data.startsWith(CB.TRK_VIEW)) {
    const trackerId = Number.parseInt(data.slice(CB.TRK_VIEW.length), 10);
    const summary = Number.isInteger(trackerId)
      ? await trackers.getSummary(trackerId, istYearMonth())
      : null;
    if (!summary) {
      await tg.answerCallbackQuery(cq.id, "Ledger unavailable.", true);
      return true;
    }
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderTrackerDashboardCard(summary),
        reply_markup: trackerDashboardKeyboard(summary.tracker, true),
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 4. Refresh Ledger Dashboard Card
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

  // 5. Toggle Include in Monthly Ledger (ON <-> OFF)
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

  // 6. Export Long-Term Ledger CSV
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

  // 7. Archive Long-Term Ledger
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
        text: `<b>📒 Long-Term Ledger Archived</b> · <code>${escapeHTML(tracker.tag)}</code>\n<i>History remains preserved in your database. Recreate with <code>/ledger new ${escapeHTML(tracker.name)}</code> to reactivate anytime.</i>`,
        reply_markup: { inline_keyboard: [] },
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

  return false;
}
