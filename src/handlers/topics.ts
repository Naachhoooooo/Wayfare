import { EventsRepo } from "../db/events";
import { TrackersRepo } from "../db/trackers";
import { UsersRepo } from "../db/users";
import { Env } from "../types/env";
import { WorkspaceConfig } from "../types/domain";
import { TelegramMessage } from "../types/telegram";
import { logAuditEvent } from "../services/audit";
import {
  refreshEventPinnedDashboards,
  refreshPinnedDashboard,
  refreshTrackerPinnedDashboard,
} from "../services/dashboard";
import { TelegramClient } from "../services/telegram";
import { displayHandle } from "../domain/money";
import { renderTopicOnboardingCard } from "../ui/cards";
import { escapeHTML } from "../ui/html";
import { topicClosedKeyboard, topicOnboardingKeyboard } from "../ui/keyboards";

export async function handleForumTopicLifecycle(
  msg: TelegramMessage,
  env: Env,
  tg: TelegramClient,
  ctx: ExecutionContext,
  ws: WorkspaceConfig
): Promise<Response | null> {
  const threadId = msg.message_thread_id;
  if (!threadId || !msg.from) return null;

  const users = new UsersRepo(env.DB);
  const events = new EventsRepo(env.DB);
  const trackers = new TrackersRepo(env.DB);

  // 1. Manually created #Topic -> Auto-register Event (with 1-tap Switch to Long-Term Ledger option)
  if (msg.forum_topic_created) {
    const rawName = msg.forum_topic_created.name.trim();
    if (!rawName.startsWith("#")) return new Response("OK");

    // If this topic was just created programmatically by /ledger new, skip Event onboarding!
    const existingTracker = await trackers.getByThreadId(threadId, true);
    if (existingTracker) return new Response("OK");

    const tag = rawName.split(/\s+/)[0];
    const owner = await users.syncUser(msg.from);
    const { event, custodian } = await events.createEventFromTopic({
      tag,
      name: rawName,
      threadId,
      ownerUser: owner,
    });

    const handle = displayHandle(owner.username, owner.first_name);
    ctx.waitUntil(
      Promise.all([
        logAuditEvent({
          env,
          tg,
          ws,
          action: "EVENT_CREATE",
          actorUserId: owner.id,
          actorLabel: handle,
          refType: "EVENT",
          refId: String(event.id),
          details: `created event ${event.tag} (thread ${threadId})`,
        }),
        refreshPinnedDashboard(env, tg, ws),
        refreshEventPinnedDashboards(env, tg, ws, event.id, { targetSurface: "TOPIC" }),
      ])
    );

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderTopicOnboardingCard({
        tag: event.tag,
        custodianName: custodian.display_name,
        memberNames: [custodian.display_name],
        targetBudgetPaise: event.target_budget_paise,
      }),
      reply_markup: topicOnboardingKeyboard(threadId, event.id),
    });
  }

  // 2. Topic renamed -> Sync Event or Solo Personal Tracker tag/name
  if (msg.forum_topic_edited?.name) {
    const newName = msg.forum_topic_edited.name.trim();
    const updatedTracker = await trackers.renameByThreadId(threadId, newName);
    if (updatedTracker) {
      ctx.waitUntil(refreshTrackerPinnedDashboard(env, tg, ws, updatedTracker.id));
      return new Response("OK");
    }

    const updated = await events.renameByThreadId(threadId, newName);
    if (updated) {
      const owner = await users.syncUser(msg.from);
      ctx.waitUntil(
        Promise.all([
          refreshEventPinnedDashboards(env, tg, ws, updated.id),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "EVENT_RENAME",
            actorUserId: owner.id,
            actorLabel: displayHandle(owner.username, owner.first_name),
            refType: "EVENT",
            refId: String(updated.id),
            details: `renamed topic to ${updated.tag}`,
          }),
        ])
      );
    }
    return new Response("OK");
  }

  // 3. Topic closed -> Mark CLOSED (Event) or ARCHIVED (Personal Tracker)
  if (msg.forum_topic_closed) {
    const tracker = await trackers.getByThreadId(threadId);
    if (tracker) {
      await trackers.setStatus(tracker.id, "ARCHIVED");
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `<b>${escapeHTML(tracker.tag)} Archived</b>\n<i>Personal tracker paused. Reopen this topic anytime to resume logging.</i>`,
      });
    }

    const event = await events.getByThreadId(threadId);
    if (!event) return new Response("OK");
    await events.setStatus(event.id, "CLOSED");
    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: `<b>${escapeHTML(event.tag)} Closed</b>\n<i>Topic closed. Run final settlement below.</i>`,
      reply_markup: topicClosedKeyboard(event.id),
    });
  }

  // 4. Topic reopened -> Restore ACTIVE status
  if (msg.forum_topic_reopened) {
    const tracker = await trackers.getByThreadId(threadId, true);
    if (tracker) {
      await trackers.setStatus(tracker.id, "ACTIVE");
      ctx.waitUntil(refreshTrackerPinnedDashboard(env, tg, ws, tracker.id));
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `<b>${escapeHTML(tracker.tag)} Reopened</b>\n<i>Personal tracker active again.</i>`,
      });
    }

    const event = await events.getByThreadId(threadId, true);
    if (!event) return new Response("OK");
    await events.setStatus(event.id, "ACTIVE");
    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: `<b>${escapeHTML(event.tag)} Reopened</b>\n<i>Event ledger reopened.</i>`,
    });
  }

  return null;
}
