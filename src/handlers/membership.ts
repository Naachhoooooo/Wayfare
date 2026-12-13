import { Env } from "../types/env";
import { TelegramChatMemberUpdated } from "../types/telegram";
import { isOwner } from "../services/security";
import { TelegramClient } from "../services/telegram";

// Auto-evict Wayfare immediately if anyone other than OWNER_TELEGRAM_ID adds it to any group.
export async function handleMyChatMember(
  update: TelegramChatMemberUpdated,
  env: Env,
  tg: TelegramClient
): Promise<void> {
  const newStatus = update.new_chat_member.status;
  const oldStatus = update.old_chat_member.status;
  const joined =
    (oldStatus === "left" || oldStatus === "kicked") &&
    (newStatus === "member" || newStatus === "administrator");

  if (!joined) return;
  if (update.chat.type === "private") return;

  if (!isOwner(env, update.from.id)) {
    await tg.leaveChat(update.chat.id);
  }
}
