import { CONFIRM_TTL_SECONDS, MIRROR_PAIR_TTL_SECONDS } from "../../config/constants";
import { computeMinCashFlow } from "../../domain/mincashflow";
import { buildShareableTripReport } from "../../domain/report";
import { TelegramClient } from "../../services/telegram";
import { MirrorMode } from "../../types/domain";
import {
  renderCommandSyntaxCard,
  renderMirrorActiveCard,
  renderMirrorHubCard,
  renderMirrorPairingCard,
  renderSettlementOverviewCard,
  renderWipeConfirmCard,
} from "../../ui/cards";
import { escapeHTML } from "../../ui/html";
import {
  confirmKeyboard,
  mirrorActiveKeyboard,
  mirrorHubKeyboard,
  mirrorPairingKeyboard,
  settlementOverviewKeyboard,
  tripReportKeyboard,
} from "../../ui/keyboards";
import { OwnerCommandContext } from "./context";
import { completeMirrorLink } from "./mirror-link";

export async function handleEventLifecycleCommands(c: OwnerCommandContext): Promise<Response | null> {
  const { msg, cmd, args, threadId, env, tg, ctx, ws, actor, actorLabel, repos } = c;
  const { actions, events, ledger, mirrors, settlements, wsRepo } = repos;

  if (cmd === "/settle") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Use <code>/settle</code> inside an active <code>#Event</code> topic.`,
      });
    }
    const { members, totalSpendPaise, ledgerVersion } = await ledger.calculateEventNetBalances(evt.id);
    const { transfers, parityDeltaPaise, parityAllowed } = computeMinCashFlow(members);
    const openRows = await settlements.syncOpenTransfers(evt.id, evt.tag, transfers, ledgerVersion);

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderSettlementOverviewCard({
        eventTag: evt.tag,
        totalSpendPaise,
        memberLabels: members.map((m) => m.label),
        transfers: openRows,
        parityDeltaPaise,
        parityAllowed,
      }),
      reply_markup: settlementOverviewKeyboard(evt.id, openRows.length > 0, true),
    });
  }

  if (cmd === "/report") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Use <code>/report</code> inside an active <code>#Event</code> topic.`,
      });
    }
    const summary = await ledger.getPoolSummary(evt.id);
    if (!summary) return new Response("OK");
    const [{ members, ledgerVersion }, categories] = await Promise.all([
      ledger.calculateEventNetBalances(evt.id),
      ledger.getEventCategoryBreakdown(evt.id),
    ]);
    const { transfers, parityDeltaPaise, parityAllowed } = computeMinCashFlow(members);
    const openRows = await settlements.syncOpenTransfers(evt.id, summary.tag, transfers, ledgerVersion);
    const report = buildShareableTripReport({
      summary,
      categories,
      members,
      transfers: openRows,
      parityDeltaPaise,
      parityAllowed,
    });
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: `<pre>${escapeHTML(report)}</pre>`,
      reply_markup: tripReportKeyboard(evt.id, true),
    });
  }

  if (cmd === "/mirror") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (!evt) {
      const [activeEvents, activeMirrors] = await Promise.all([
        events.listActive(),
        mirrors.listActive(),
      ]);
      const mirrorByEvent = new Map(activeMirrors.map((m) => [m.event_id, m]));
      const items = activeEvents.map((e) => ({
        event: e,
        mirror: mirrorByEvent.get(e.id) ?? null,
      }));
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderMirrorHubCard(items),
        reply_markup: mirrorHubKeyboard(items),
      });
    }

    const existing = await mirrors.getByEventId(evt.id);
    if (existing) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderMirrorActiveCard(evt.tag, existing),
        reply_markup: mirrorActiveKeyboard(evt.id, existing.mode, existing.is_paused === 1, true),
      });
    }

    // Fallback: /mirror -419283746 [collab]
    if (args[0] && /^-\d+$/.test(args[0])) {
      const targetGroupId = args[0];
      const [chatRes, ownerMemberRes] = await Promise.all([
        tg.getChat(targetGroupId),
        tg.getChatMember(targetGroupId, msg.from!.id),
      ]);
      if (!chatRes.ok || !chatRes.result) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `Could not reach group <code>${escapeHTML(targetGroupId)}</code>. Make sure Wayfare is added to that group first.`,
        });
      }
      const ownerStatus = ownerMemberRes.result?.status;
      if (!ownerMemberRes.ok || (ownerStatus !== "creator" && ownerStatus !== "administrator")) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `You must be an admin or creator of <code>${escapeHTML(chatRes.result.title || targetGroupId)}</code> to link it.`,
        });
      }

      let mode: MirrorMode = args[1]?.toLowerCase() === "collab" ? "COLLAB" : "READ_ONLY";
      const pendingPair = await actions.findLatestPendingMirrorPairForEvent(evt.id, msg.from!.id);
      if (pendingPair) {
        try {
          const p = JSON.parse(pendingPair.payload_json) as { mode?: MirrorMode };
          if (!args[1] && p.mode) mode = p.mode;
        } catch {
          // ignore
        }
        await actions.deletePendingAction(pendingPair.token);
      }

      return completeMirrorLink({
        env,
        tg,
        ctx,
        ws,
        ownerUserId: actor.id,
        ownerLabel: actorLabel,
        eventId: evt.id,
        eventTag: evt.tag,
        mirrorChatId: targetGroupId,
        mirrorTitle: chatRes.result.title || "Event Group",
        mode,
        replyChatId: msg.chat.id,
        replyThreadId: threadId,
      });
    }

    let botUsername = ws.bot_username;
    if (!botUsername) {
      const me = await tg.getMe();
      if (me.ok && me.result?.username) {
        botUsername = me.result.username;
        await wsRepo.setBotUsername(botUsername);
      }
    }

    const initialMode: MirrorMode = args[0]?.toLowerCase() === "collab" ? "COLLAB" : "READ_ONLY";
    const token = await actions.stagePendingAction({
      prefix: "MIR",
      actionType: "MIRROR_PAIR",
      actorTelegramId: msg.from!.id,
      ttlSeconds: MIRROR_PAIR_TTL_SECONDS,
      payload: { eventId: evt.id, eventTag: evt.tag, mode: initialMode },
    });

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderMirrorPairingCard({ eventTag: evt.tag, token, mode: initialMode }),
      reply_markup: mirrorPairingKeyboard({
        token,
        mode: initialMode,
        botUsername,
        includeBackToHub: true,
      }),
    });
  }

  if (cmd === "/wipe") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Use <code>/wipe</code> inside an active <code>#Event</code> topic.`,
      });
    }
    const stats = await events.getEventStats(evt.id);
    const token = await actions.stagePendingAction({
      prefix: "ACT",
      actionType: "WIPE",
      actorTelegramId: msg.from!.id,
      ttlSeconds: CONFIRM_TTL_SECONDS,
      payload: { eventId: evt.id, eventTag: evt.tag },
    });
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderWipeConfirmCard(evt.tag, stats, false),
      reply_markup: confirmKeyboard(token, "Confirm Archive"),
    });
  }

  if (cmd === "/hardwipe") {
    const tag = args[0];
    if (!tag) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/hardwipe",
          title: "Permanently Purge an Event",
          syntax: "/hardwipe <#EventTag>",
          examples: ["/hardwipe #Goa2026"],
          note: "Irreversible after 60-second confirmation. Use /wipe inside an event topic to archive reversibly.",
        }),
      });
    }
    const evt = await events.getByTag(tag, true);
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Event <code>${escapeHTML(tag)}</code> not found.`,
      });
    }
    const stats = await events.getEventStats(evt.id);
    const token = await actions.stagePendingAction({
      prefix: "ACT",
      actionType: "HARDWIPE",
      actorTelegramId: msg.from!.id,
      ttlSeconds: CONFIRM_TTL_SECONDS,
      payload: { eventId: evt.id, eventTag: evt.tag },
    });
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderWipeConfirmCard(evt.tag, stats, true),
      reply_markup: confirmKeyboard(token, "Permanently Purge"),
    });
  }

  return null;
}
