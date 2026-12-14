// Wayfare v4.2.0 — Cloudflare Workers Free Tier Entrypoint
// Single-Owner Core + Running Casebook Ledgers + Unified Guided Entry + Live Event Groups

import { ActionsRepo } from "./db/actions";
import { claimUpdateId } from "./db/client";
import { DraftsRepo } from "./db/drafts";
import { EventsRepo } from "./db/events";
import { MirrorsRepo } from "./db/mirrors";
import { UsersRepo } from "./db/users";
import { WorkspaceRepo } from "./db/workspace";
import { parseExpenseString } from "./domain/parser";
import { handleCallbackQuery } from "./handlers/callbacks";
import { handleHubPromptTextReply } from "./handlers/callbacks/hub";
import { handleLedgerPromptTextReply } from "./handlers/callbacks/trackers";
import { handleTxEditPromptReply } from "./handlers/callbacks/tx-edit";
import { handleCommand } from "./handlers/commands";
import { handleDraftTextReply } from "./handlers/drafts";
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
import { PendingActionRecord, TxDraftRecord } from "./types/domain";
import { TelegramUpdate } from "./types/telegram";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const pathname = new URL(request.url).pathname;

    // Built-in authenticated Telegram webhook registration console
    if (pathname === "/setup") {
      return handleSetupRequest(request, env);
    }

    if (request.method !== "POST") {
      return new Response("Wayfare v4.2.0 Online", { status: 200 });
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
      const wsRepo = new WorkspaceRepo(env.DB);
      const ws = await wsRepo.get();

      // Remember Owner private DM chat_id automatically so DM pinned dashboard stays synced
      if (owner && chat.type === "private" && ws.dm_chat_id !== String(chat.id)) {
        ws.dm_chat_id = String(chat.id);
        ctx.waitUntil(
          wsRepo.setDmChatId(String(chat.id)).catch((e) => console.warn("DM chat_id sync failed:", e))
        );
      }

      const msgText = update.message?.text?.trim() || "";
      const inOwnerPrivateVault =
        owner &&
        (chat.type === "private" ||
          (ws.supergroup_id !== null && String(chat.id) === ws.supergroup_id) ||
          msgText.startsWith("/config"));

      let activeMirror = null;
      let groupActiveDraft: TxDraftRecord | null = null;
      let groupEditPrompt: PendingActionRecord | null = null;

      if (!inOwnerPrivateVault) {
        const mirrors = new MirrorsRepo(env.DB);
        activeMirror = await mirrors.getActiveByChatId(String(chat.id));

        const isMirrorHandshake =
          owner && /^\/(?:start|mirror)(?:@\S+)?\s+(?:m_|MIR-)/i.test(msgText);

        if (!activeMirror && !isMirrorHandshake) {
          return new Response("OK"); // Drop foreign chats/DMs silently — 0 D1 writes
        }

        // Zero-write banter gate in Event Group Chats:
        // Plain text is ignored (0 D1 writes) UNLESS this member has an active guided draft or edit prompt in this chat.
        if (activeMirror && update.message && !update.message.photo && !update.message.document) {
          if (!msgText.startsWith("/")) {
            groupActiveDraft = await new DraftsRepo(env.DB).getActiveForSlot(
              String(chat.id),
              update.message.message_thread_id,
              actorId
            );
            if (!groupActiveDraft) {
              groupEditPrompt = await new ActionsRepo(env.DB).findActivePromptForSlot(
                String(chat.id),
                update.message.message_thread_id,
                actorId,
                ["TX_EDIT_PROMPT"]
              );
            }
            if (!groupActiveDraft && !groupEditPrompt) return new Response("OK");
          }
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
        // Clear any abandoned draft in this chat/topic slot so commands never leave stale prompts behind
        const draftsRepo = new DraftsRepo(env.DB);
        const staleDraft = await draftsRepo.getActiveForSlot(
          String(chat.id),
          msg.message_thread_id,
          actorId
        );
        if (staleDraft) {
          await draftsRepo.deleteDraft(staleDraft.token, actorId).catch(() => undefined);
          if (staleDraft.draft_message_id) {
            ctx.waitUntil(
              tg
                .safeEditReplyMarkup({
                  chat_id: chat.id,
                  message_id: staleDraft.draft_message_id,
                  reply_markup: { inline_keyboard: [] },
                })
                .catch(() => undefined)
            );
          }
        }
        const clearedPromptIds = await new ActionsRepo(env.DB).clearPromptsForSlot(
          String(chat.id),
          msg.message_thread_id,
          actorId
        );
        if (clearedPromptIds.length > 0) {
          ctx.waitUntil(
            Promise.all(
              clearedPromptIds.map((pid) =>
                tg
                  .safeEditReplyMarkup({
                    chat_id: chat.id,
                    message_id: pid,
                    reply_markup: { inline_keyboard: [] },
                  })
                  .catch(() => undefined)
              )
            )
          );
        }
        return await handleCommand(msg, env, tg, ctx, ws, activeMirror);
      }

      // 8. Active Guided Transaction Draft or Member Edit Prompt Reply (Event Group)
      if (groupActiveDraft) {
        return await handleDraftTextReply({
          msg,
          draft: groupActiveDraft,
          env,
          tg,
          ctx,
          ws,
          activeMirror,
        });
      }

      if (groupEditPrompt) {
        return await handleTxEditPromptReply({
          msg,
          prompt: groupEditPrompt,
          env,
          tg,
          ctx,
          ws,
          activeMirror,
        });
      }

      if (inOwnerPrivateVault) {
        // 8b. Active Interactive Prompt (Ledger, Balances/IOU/Reminder Hub, or Owner TX Edit)
        const activePrompt = await new ActionsRepo(env.DB).findActivePromptForSlot(
          String(chat.id),
          msg.message_thread_id,
          actorId
        );
        if (activePrompt) {
          if (
            activePrompt.action_type === "LEDGER_CREATE_PROMPT" ||
            activePrompt.action_type === "LEDGER_BUDGET_PROMPT" ||
            activePrompt.action_type === "LEDGER_ENTRY_PROMPT"
          ) {
            return await handleLedgerPromptTextReply({
              msg,
              prompt: activePrompt,
              env,
              tg,
              ctx,
              ws,
            });
          }
          if (activePrompt.action_type === "TX_EDIT_PROMPT") {
            return await handleTxEditPromptReply({
              msg,
              prompt: activePrompt,
              env,
              tg,
              ctx,
              ws,
              activeMirror: null,
            });
          }
          return await handleHubPromptTextReply({
            msg,
            prompt: activePrompt,
            env,
            tg,
            ctx,
            ws,
          });
        }

        const draftsRepo = new DraftsRepo(env.DB);
        const vaultDraft = await draftsRepo.getActiveForSlot(
          String(chat.id),
          msg.message_thread_id,
          actorId
        );
        if (vaultDraft) {
          // If the user sends a complete one-line expense (e.g. "shawarma 200") while an older
          // AMOUNT or METHOD draft is still sitting open, cancel the stale draft and log immediately!
          const quickParsed =
            vaultDraft.step === "AMOUNT" || vaultDraft.step === "METHOD"
              ? parseExpenseString(msgText, { strictChatFilter: false })
              : null;
          const isCompleteOneLiner = Boolean(
            quickParsed &&
              quickParsed.isExpenseCandidate &&
              !quickParsed.isAmbiguous &&
              quickParsed.amountPaise > 0 &&
              quickParsed.description !== "General Expense"
          );

          if (isCompleteOneLiner) {
            await draftsRepo.deleteDraft(vaultDraft.token, actorId);
            if (vaultDraft.draft_message_id) {
              ctx.waitUntil(
                tg
                  .safeEditReplyMarkup({
                    chat_id: chat.id,
                    message_id: vaultDraft.draft_message_id,
                    reply_markup: { inline_keyboard: [] },
                  })
                  .catch(() => undefined)
              );
            }
          } else {
            return await handleDraftTextReply({
              msg,
              draft: vaultDraft,
              env,
              tg,
              ctx,
              ws,
              activeMirror: null,
            });
          }
        }
      }

      // 9. Slashless Natural Expense Parsing & Bare-Amount Guided Trigger (Zone 1 ONLY)
      if (!inOwnerPrivateVault) return new Response("OK");
      return await handleExpenseMessage(msg, env, tg, ctx, ws);
    } catch (err) {
      console.error("Wayfare v4 unhandled error:", err);
      if (update.callback_query?.id) {
        await tg
          .answerCallbackQuery(update.callback_query.id, "Something went wrong — please try again.", true)
          .catch(() => undefined);
      }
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
