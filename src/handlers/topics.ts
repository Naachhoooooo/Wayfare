import { EventsRepo } from "../db/events";
import { UsersRepo } from "../db/users";
import { Env } from "../types/env";
import { WorkspaceConfig } from "../types/domain";
import { TelegramMessage } from "../types/telegram";
import { logAuditEvent } from "../services/audit";
import { refreshEventPinnedDashboards, refreshPinnedDashboard } from "../services/dashboard";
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

  // 1. Manually created #Topic -> Auto-register Trip
  if (msg.forum_topic_created) {
    const rawName = msg.forum_topic_created.name.trim();
    if (!rawName.startsWith("#")) return new Response("OK");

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

  // 2. Topic renamed -> Sync event tag/name
  if (msg.forum_topic_edited?.name) {
    const updated = await events.renameByThreadId(threadId, msg.forum_topic_edited.name.trim());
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

  // 3. Topic closed -> Mark CLOSED & prompt one-tap final settlement
  if (msg.forum_topic_closed) {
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
