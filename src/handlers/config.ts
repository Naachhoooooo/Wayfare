import { syncTelegramCommandMenu } from "../config/commands";
import { TOPIC_COLORS } from "../config/constants";
import { UsersRepo } from "../db/users";
import { WorkspaceRepo } from "../db/workspace";
import { refreshPinnedDashboard } from "../services/dashboard";
import { TelegramClient } from "../services/telegram";
import { WorkspaceConfig } from "../types/domain";
import { Env } from "../types/env";
import { InlineKeyboardMarkup, TelegramMessage, TelegramUser } from "../types/telegram";
import { renderConfigFailedCard, renderConfigReadyCard } from "../ui/cards";
import { configFailedKeyboard, configReadyKeyboard } from "../ui/keyboards";

export async function runWorkspaceProvisioning(params: {
  targetChatId: string;
  actorUser: TelegramUser;
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
}): Promise<{ ok: boolean; text: string; replyMarkup?: InlineKeyboardMarkup }> {
  const { targetChatId, actorUser, env, tg, ws } = params;

  const meRes = await tg.getMe();
  const botId = meRes.result?.id;
  const botUsername = meRes.result?.username ?? ws.bot_username ?? null;
  if (!botId) {
    return {
      ok: false,
      text: `<b>Telegram API Error</b>\nCould not fetch bot identity. Check <code>TELEGRAM_BOT_TOKEN</code>.`,
    };
  }

  const [chatRes, memberRes] = await Promise.all([
    tg.getChat(targetChatId),
    tg.getChatMember(targetChatId, botId),
  ]);

  const chatTitle = chatRes.result?.title || targetChatId;
  const isForum = Boolean(chatRes.ok && chatRes.result?.is_forum);
  const member = memberRes.result;
  const isAdmin = Boolean(memberRes.ok && member && (member.status === "administrator" || member.status === "creator"));
  const canManageTopics = Boolean(member?.can_manage_topics || member?.status === "creator");
  const canDeleteMessages = Boolean(member?.can_delete_messages || member?.status === "creator");
  const canPinMessages = Boolean(member?.can_pin_messages || member?.status === "creator");

  if (!isForum || !isAdmin || !canManageTopics || !canDeleteMessages || !canPinMessages) {
    return {
      ok: false,
      text: renderConfigFailedCard(chatTitle, targetChatId, {
        isForum,
        isAdmin,
        canManageTopics,
        canDeleteMessages,
        canPinMessages,
      }),
      replyMarkup: configFailedKeyboard(targetChatId),
    };
  }

  const sameGroup = ws.supergroup_id === targetChatId;

  async function ensureTopic(existingId: number | null, name: string, color: number): Promise<number> {
    if (sameGroup && existingId) return existingId;
    const created = await tg.createForumTopic(targetChatId, name, color);
    if (!created.ok || !created.result?.message_thread_id) {
      throw new Error(`Failed to create topic "${name}": ${created.description ?? "unknown error"}`);
    }
    return created.result.message_thread_id;
  }

  try {
    const topicDashboard = await ensureTopic(ws.topic_dashboard, "Dashboard", TOPIC_COLORS.BLUE);
    const topicPersonal = await ensureTopic(ws.topic_personal, "Personal", TOPIC_COLORS.GREEN);
    const topicReceipts = await ensureTopic(ws.topic_receipts, "Receipts", TOPIC_COLORS.YELLOW);
    const topicAuditLog = await ensureTopic(ws.topic_audit_log, "Audit Log", TOPIC_COLORS.VIOLET);
    const topicReminders = await ensureTopic(ws.topic_reminders, "Reminders", TOPIC_COLORS.RED);

    const users = new UsersRepo(env.DB);
    await users.syncUser(actorUser);

    const wsRepo = new WorkspaceRepo(env.DB);
    await wsRepo.saveProvisionedTopics({
      supergroupId: targetChatId,
      topicDashboard,
      topicPersonal,
      topicReceipts,
      topicAuditLog,
      topicReminders,
      dashboardMessageId: sameGroup ? ws.dashboard_message_id : null,
      botUsername,
    });

    const refreshedWs = await wsRepo.get();
    const [, commandsSynced] = await Promise.all([
      refreshPinnedDashboard(env, tg, refreshedWs),
      syncTelegramCommandMenu(tg, targetChatId).catch(() => false),
    ]);

    return {
      ok: true,
      text: renderConfigReadyCard(chatTitle, refreshedWs.tone, commandsSynced),
      replyMarkup: configReadyKeyboard(),
    };
  } catch (err) {
    console.error("/config provisioning failed:", err);
    return {
      ok: false,
      text: `<b>Provisioning Error</b>\nCould not create all 5 topics. Verify bot admin permissions and tap <b>Re-check Setup</b>.`,
      replyMarkup: configFailedKeyboard(targetChatId),
    };
  }
}

export async function handleConfigCommand(
  msg: TelegramMessage,
  args: string[],
  env: Env,
  tg: TelegramClient,
  ws: WorkspaceConfig
): Promise<Response> {
  if (!msg.from) return new Response("OK");

  const targetChatId =
    args[0] && /^-100\d+$/.test(args[0].trim())
      ? args[0].trim()
      : msg.chat.type === "supergroup"
        ? String(msg.chat.id)
        : null;

  if (!targetChatId) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: msg.message_thread_id,
      text: `Run <code>/config</code> inside your Forum-enabled Supergroup, or send <code>/config -100xxxxxxxxxx</code> in DM.`,
    });
  }

  const outcome = await runWorkspaceProvisioning({
    targetChatId,
    actorUser: msg.from,
    env,
    tg,
    ws,
  });

  return TelegramClient.webhookResponse("sendMessage", {
    chat_id: msg.chat.id,
    message_thread_id: msg.message_thread_id,
    text: outcome.text,
    ...(outcome.replyMarkup ? { reply_markup: outcome.replyMarkup } : {}),
  });
}
