import { EventsRepo } from "../../db/events";
import { MirrorsRepo } from "../../db/mirrors";
import { logAuditEvent } from "../../services/audit";
import { refreshEventPinnedDashboards } from "../../services/dashboard";
import { TelegramClient } from "../../services/telegram";
import { Env } from "../../types/env";
import { MirrorMode, WorkspaceConfig } from "../../types/domain";
import { renderMirrorActiveCard } from "../../ui/cards";
import { escapeHTML } from "../../ui/html";
import { mirrorActiveKeyboard } from "../../ui/keyboards";

export async function completeMirrorLink(params: {
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  ownerUserId: number;
  ownerLabel: string;
  eventId: number;
  eventTag: string;
  mirrorChatId: string;
  mirrorTitle: string;
  mode: MirrorMode;
  replyChatId: number | string;
  replyThreadId?: number;
}): Promise<Response> {
  const { env, tg, ctx, ws, ownerUserId, ownerLabel, eventId, eventTag, mirrorChatId, mirrorTitle, mode } = params;
  const mirrors = new MirrorsRepo(env.DB);
  const events = new EventsRepo(env.DB);

  if (ws.supergroup_id && mirrorChatId === ws.supergroup_id) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: params.replyChatId,
      message_thread_id: params.replyThreadId,
      text: `Cannot link your private workspace Supergroup as an Event Group.`,
    });
  }

  const alreadyLinked = await mirrors.getActiveByChatId(mirrorChatId);
  if (alreadyLinked && alreadyLinked.event_id !== eventId) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: params.replyChatId,
      message_thread_id: params.replyThreadId,
      text: `That group is already linked to another active event. Unlink it first.`,
    });
  }

  const linked = await mirrors.link({ eventId, mirrorChatId, mirrorTitle, mode });
  const event = await events.getById(eventId);

  ctx.waitUntil(
    (async () => {
      if (ws.supergroup_id && event) {
        await tg.sendMessage({
          chat_id: ws.supergroup_id,
          message_thread_id: event.thread_id,
          text: renderMirrorActiveCard(eventTag, linked),
          reply_markup: mirrorActiveKeyboard(eventId, linked.mode, linked.is_paused === 1, true),
          silent: true,
        });
      }
      await Promise.all([
        refreshEventPinnedDashboards(env, tg, ws, eventId, {
          targetSurface: "MIRROR",
          forceRepin: true,
        }),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "MIRROR_LINK",
          actorUserId: ownerUserId,
          actorLabel: ownerLabel,
          refType: "EVENT",
          refId: String(eventId),
          details: `linked Event Group "${mirrorTitle}" (${mirrorChatId}) to ${eventTag} [${mode}]`,
        }),
      ]);
    })()
  );

  const modeNote =
    mode === "COLLAB"
      ? `Collaborative mode active — event members can submit expenses via <code>/add</code>, attach receipts, or request edits on slips (all verified by the Event Manager).`
      : `Event Manager Only mode active — live event expenses and balances will mirror here automatically.`;

  return TelegramClient.webhookResponse("sendMessage", {
    chat_id: mirrorChatId,
    text: `<b>${escapeHTML(eventTag)}</b> · Event Group Linked\n${modeNote}`,
  });
}
