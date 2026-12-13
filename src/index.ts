// Wayfare v3.10 — Cloudflare Workers Free Tier Entrypoint
// Single-Owner Core + Optional Live-Mirrored Event Group Chats

import { claimUpdateId } from "./db/client";
import { EventsRepo } from "./db/events";
import { MirrorsRepo } from "./db/mirrors";
import { UsersRepo } from "./db/users";
import { WorkspaceRepo } from "./db/workspace";
import { handleCallbackQuery } from "./handlers/callbacks";
import { handleCommand } from "./handlers/commands";
import { handleExpenseMessage } from "./handlers/expenses";
import { handleMyChatMember } from "./handlers/membership";
import { handleReceiptSubmission } from "./handlers/receipts";
import { handleSetupRequest } from "./handlers/setup";
import { handleForumTopicLifecycle } from "./handlers/topics";
import { runDailyRemindersJob } from "./jobs/daily-reminders";
import { runMonthlyDigestJob } from "./jobs/monthly-digest";
import { isOwner, verifyWebhookSecret } from "./services/security";
import { TelegramClient } from "./services/telegram";
import { Env } from "./types/env";
import { TelegramUpdate } from "./types/telegram";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const pathname = new URL(request.url).pathname;

    // Built-in authenticated Telegram webhook registration console
    if (pathname === "/setup") {
      return handleSetupRequest(request, env);
    }

    if (request.method !== "POST") {
      return new Response("Wayfare v3.10 Online", { status: 200 });
    }

    // 1. Constant-time SHA-256 webhook secret check
    if (!(await verifyWebhookSecret(request, env))) {
      return new Response("Unauthorized", { status: 401 });
    }

    let update: TelegramUpdate;
    try {
      update = (await request.json()) as TelegramUpdate;
    } catch {
      return new Response("Bad Request", { status: 400 });
    }

    if (!env.TELEGRAM_BOT_TOKEN?.trim()) {
      console.error("TELEGRAM_BOT_TOKEN secret is not configured.");
      return new Response("Bot misconfigured", { status: 500 });
    }

    const tg = new TelegramClient(env.TELEGRAM_BOT_TOKEN.trim());

    try {
      // 2. Auto-evict from unauthorized groups (0 D1 writes)
      if (update.my_chat_member) {
        await handleMyChatMember(update.my_chat_member, env, tg);
        return new Response("OK");
      }

      // 3. Seamless regular-group -> supergroup chat_id migration
      if (update.message?.migrate_to_chat_id) {
        const mirrors = new MirrorsRepo(env.DB);
        await mirrors.migrateChatId(
          String(update.message.chat.id),
          String(update.message.migrate_to_chat_id)
        );
        return new Response("OK");
      }

      // 4. Fast-path Zone Classifier BEFORE burning a D1 write on claimUpdateId
      const actorId = update.callback_query?.from.id ?? update.message?.from?.id;
      const chat = update.callback_query?.message?.chat ?? update.message?.chat;
      if (!actorId || !chat) return new Response("OK");

      const owner = isOwner(env, actorId);
      const ws = await new WorkspaceRepo(env.DB).get();

      const msgText = update.message?.text?.trim() || "";
      const inOwnerPrivateVault =
        owner &&
        (chat.type === "private" ||
          (ws.supergroup_id !== null && String(chat.id) === ws.supergroup_id) ||
          msgText.startsWith("/config"));

      let activeMirror = null;
      if (!inOwnerPrivateVault) {
        const mirrors = new MirrorsRepo(env.DB);
        activeMirror = await mirrors.getActiveByChatId(String(chat.id));

        const isMirrorHandshake =
          owner && /^\/(?:start|mirror)(?:@\S+)?\s+(?:m_|MIR-)/i.test(msgText);

        if (!activeMirror && !isMirrorHandshake) {
          return new Response("OK"); // Drop foreign chats/DMs silently — 0 D1 writes
        }

        // Hard Rule: NO slashless plain-text logging inside Event Group Chats
        if (activeMirror && update.message && !update.message.photo && !update.message.document) {
          if (!msgText.startsWith("/")) return new Response("OK");
        }
      }

      // 5. Idempotency claim (reached ONLY by valid, actionable updates)
      if (typeof update.update_id === "number") {
        const fresh = await claimUpdateId(env.DB, update.update_id);
        if (!fresh) return new Response("OK");
      }

      // 5b. Record Event Group member sightings for /members manual mapping (0 writes on plain banter)
      if (activeMirror) {
        const seenTgUser = update.callback_query?.from ?? update.message?.from;
        if (seenTgUser && !seenTgUser.is_bot) {
          ctx.waitUntil(
            (async () => {
              const synced = await new UsersRepo(env.DB).syncUser(seenTgUser);
              await new EventsRepo(env.DB).recordSeenUser(activeMirror.event_id, synced.id);
            })().catch((e) => console.warn("Event Group sighting sync failed:", e))
          );
        }
      }

      if (update.callback_query) {
        return await handleCallbackQuery(update.callback_query, env, tg, ctx, ws, activeMirror);
      }

      const msg = update.message;
      if (!msg || !msg.from) return new Response("OK");

      // 6. Forum Topic Lifecycle (Zone 1 only)
      if (
        inOwnerPrivateVault &&
        (msg.forum_topic_created || msg.forum_topic_edited || msg.forum_topic_closed || msg.forum_topic_reopened)
      ) {
        const res = await handleForumTopicLifecycle(msg, env, tg, ctx, ws);
        if (res) return res;
      }

      // 7. Photo & PDF Receipt Pipeline
      if ((msg.photo || msg.document) && msg.reply_to_message) {
        ctx.waitUntil(handleReceiptSubmission(msg, env, tg, ws, activeMirror));
        return new Response("OK");
      }

      if (!msgText) return new Response("OK");

      if (msgText.startsWith("/")) {
        return await handleCommand(msg, env, tg, ctx, ws, activeMirror);
      }

      // 8. Slashless Natural Expense Parsing (Zone 1 ONLY)
      return await handleExpenseMessage(msg, env, tg, ctx, ws);
    } catch (err) {
      console.error("Wayfare v3 unhandled error:", err);
      return new Response("OK", { status: 200 });
    }
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.TELEGRAM_BOT_TOKEN?.trim()) {
      console.error("TELEGRAM_BOT_TOKEN secret is not configured for scheduled job.");
      return;
    }
    const tg = new TelegramClient(env.TELEGRAM_BOT_TOKEN.trim());
    if (event.cron === "0 0 1 * *") {
      ctx.waitUntil(runMonthlyDigestJob(env, tg).catch((e) => console.error("Monthly digest failed:", e)));
    }
    if (event.cron === "0 9 * * *") {
      ctx.waitUntil(runDailyRemindersJob(env, tg).catch((e) => console.error("Daily reminders failed:", e)));
    }
  },
};
