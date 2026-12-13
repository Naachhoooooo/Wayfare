import { syncTelegramCommandMenu } from "../config/commands";
import { TOPIC_COLORS } from "../config/constants";
import { UsersRepo } from "../db/users";
import { WorkspaceRepo } from "../db/workspace";
import { refreshPinnedDashboard } from "../services/dashboard";
import { TelegramClient } from "../services/telegram";
import { UserRecord, WorkspaceConfig } from "../types/domain";
import { Env } from "../types/env";
import { InlineKeyboardMarkup, TelegramMessage, TelegramUser } from "../types/telegram";
import {
  renderConfigFailedCard,
  renderConfigPanelCard,
  renderConfigReadyCard,
} from "../ui/cards";
import {
  configFailedKeyboard,
  configPanelKeyboard,
  configReadyKeyboard,
} from "../ui/keyboards";

export async function buildConfigPanelView(params: {
  tg: TelegramClient;
  ws: WorkspaceConfig;
  actor: UserRecord;
  notice?: string;
}): Promise<{ text: string; replyMarkup: InlineKeyboardMarkup; chatTitle: string; chatId: string }> {
  const { tg, ws, actor, notice } = params;
  const chatId = ws.supergroup_id || "Not linked";
  let chatTitle = chatId;

  if (ws.supergroup_id) {
    const chatRes = await tg.getChat(ws.supergroup_id).catch(() => null);
    if (chatRes?.ok && chatRes.result?.title) {
      chatTitle = chatRes.result.title;
    }
  }

  const topicsReadyCount = [
    ws.topic_dashboard,
    ws.topic_personal,
    ws.topic_receipts,
    ws.topic_audit_log,
    ws.topic_reminders,
  ].filter((t) => typeof t === "number" && t > 0).length;

  const remindersOn = actor.reminder_opt_in === 1;

  return {
    chatTitle,
    chatId,
    text: renderConfigPanelCard({
      chatTitle,
      chatId,
      topicsReadyCount,
      dashboardPinned: Boolean(ws.dashboard_message_id),
      dmDashboardPinned: Boolean(ws.dm_dashboard_message_id),
      remindersOn,
      notice,
    }),
    replyMarkup: configPanelKeyboard(remindersOn),
  };
}

export async function runWorkspaceProvisioning(params: {
  targetChatId: string;
  actorUser: TelegramUser;
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
}): Promise<{ ok: boolean; text: string; replyMarkup?: InlineKeyboardMarkup; chatTitle?: string }> {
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
      chatTitle,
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
      chatTitle,
      text: renderConfigReadyCard(chatTitle, commandsSynced),
      replyMarkup: configReadyKeyboard(),
    };
  } catch (err) {
    console.error("/config provisioning failed:", err);
    return {
      ok: false,
      chatTitle,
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
  ws: WorkspaceConfig,
  actor: UserRecord
): Promise<Response> {
  if (!msg.from) return new Response("OK");

  const explicitTarget = args[0] && /^-100\d+$/.test(args[0].trim()) ? args[0].trim() : null;

  // Already linked & no explicit relink target -> Open Linked Chat Config panel
  if (
    !explicitTarget &&
    ws.supergroup_id &&
    (msg.chat.type === "private" || String(msg.chat.id) === ws.supergroup_id)
  ) {
    const panel = await buildConfigPanelView({ tg, ws, actor });
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: msg.message_thread_id,
      text: panel.text,
      reply_markup: panel.replyMarkup,
    });
  }

  const targetChatId =
    explicitTarget ?? (msg.chat.type === "supergroup" ? String(msg.chat.id) : null);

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
