// Event Group Chat Live Mirroring Service
// Sends full "as-is" cards, handles migrate_to_chat_id auto-recovery, and auto-disconnects on 403 kick.

import { MirrorsRepo } from "../db/mirrors";
import { UsersRepo } from "../db/users";
import { Env } from "../types/env";
import { EventMirrorRecord, WorkspaceConfig } from "../types/domain";
import { InlineKeyboardMarkup } from "../types/telegram";
import { logAuditEvent } from "./audit";
import { getOwnerId } from "./security";
import { TelegramApiResponse, TelegramClient } from "./telegram";

export async function sendToEventGroupWithRecovery(params: {
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
  mirror: EventMirrorRecord;
  text: string;
  replyMarkup?: InlineKeyboardMarkup;
  silent?: boolean;
  bypassPause?: boolean;
}): Promise<TelegramApiResponse<{ message_id: number }>> {
  const { env, tg, ws, mirror, text, replyMarkup, silent = true, bypassPause = false } = params;
  if (mirror.is_paused === 1 && !bypassPause) {
    return { ok: false, description: "Mirror sync paused" };
  }
  const mirrorsRepo = new MirrorsRepo(env.DB);

  let res = await tg.sendMessage({
    chat_id: mirror.mirror_chat_id,
    text,
    reply_markup: replyMarkup,
    silent,
  });

  // Transparent regular-group -> supergroup upgrade recovery
  if (!res.ok && res.parameters?.migrate_to_chat_id) {
    const newId = String(res.parameters.migrate_to_chat_id);
    await mirrorsRepo.migrateChatId(mirror.mirror_chat_id, newId);
    res = await tg.sendMessage({
      chat_id: newId,
      text,
      reply_markup: replyMarkup,
      silent,
    });
  }

  // Bot kicked from Event Group -> cleanly unlink and notify Audit Log
  if (!res.ok && res.error_code === 403) {
    await mirrorsRepo.unlinkByEventId(mirror.event_id);
    const ownerTgId = getOwnerId(env);
    const ownerUser = ownerTgId
      ? await new UsersRepo(env.DB).findByTelegramId(ownerTgId).catch(() => null)
      : null;
    await logAuditEvent({
      env,
      tg,
      ws,
      action: "MIRROR_UNLINK",
      actorUserId: ownerUser?.id ?? 1,
      actorLabel: "System",
      details: `disconnected Event Group "${mirror.mirror_title}" (bot was removed)`,
    });
  }

  return res;
}

export async function editMirroredCard(params: {
  tg: TelegramClient;
  mirror: EventMirrorRecord;
  mirrorMessageId: number | null;
  text: string;
  replyMarkup?: InlineKeyboardMarkup;
  bypassPause?: boolean;
}): Promise<void> {
  if (!params.mirrorMessageId) return;
  if (params.mirror.is_paused === 1 && !params.bypassPause) return;
  await params.tg.safeEditMessageText({
    chat_id: params.mirror.mirror_chat_id,
    message_id: params.mirrorMessageId,
    text: params.text,
    reply_markup: params.replyMarkup,
  });
}

export async function deleteOrRedactMirroredCard(params: {
  tg: TelegramClient;
  mirror: EventMirrorRecord;
  mirrorMessageId: number | null;
  fallbackHtml: string;
  bypassPause?: boolean;
}): Promise<void> {
  if (!params.mirrorMessageId) return;
  if (params.mirror.is_paused === 1 && !params.bypassPause) return;
  await params.tg.deleteOrRedact(
    params.mirror.mirror_chat_id,
    params.mirrorMessageId,
    params.fallbackHtml
  );
}
