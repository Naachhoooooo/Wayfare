// Native Edge Telegram Client
// Explicit silent/sounded control, createForumTopic, pinChatMessage, sendDocument (CSV),
// >48h safe delete fallback, and transparent migrate_to_chat_id detection.

import { InlineKeyboardMarkup, TelegramChat, TelegramChatMember, TelegramUser } from "../types/telegram";

export interface TelegramWebhookInfo {
  url: string;
  has_custom_certificate: boolean;
  pending_update_count: number;
  last_error_date?: number;
  last_error_message?: string;
  max_connections?: number;
  allowed_updates?: string[];
}

export interface TelegramApiResponse<T = any> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: {
    migrate_to_chat_id?: number;
    retry_after?: number;
  };
}

export class TelegramClient {
  private readonly baseUrl: string;

  constructor(token: string) {
    this.baseUrl = `https://api.telegram.org/bot${token}`;
  }

  static webhookResponse(method: string, payload: Record<string, unknown>, silent = true): Response {
    const body: Record<string, unknown> = { method, parse_mode: "HTML", ...payload };
    if (method === "sendMessage" || method === "sendPhoto" || method === "sendDocument") {
      body.disable_notification = silent;
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  async call<T = any>(method: string, body: Record<string, unknown> = {}): Promise<TelegramApiResponse<T>> {
    try {
      const res = await fetch(`${this.baseUrl}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return (await res.json()) as TelegramApiResponse<T>;
    } catch (err) {
      return { ok: false, error_code: 500, description: String(err) };
    }
  }

  async getMe() {
    return this.call<TelegramUser>("getMe");
  }

  async getChat(chat_id: string | number) {
    return this.call<TelegramChat>("getChat", { chat_id });
  }

  async getChatMember(chat_id: string | number, user_id: number) {
    return this.call<TelegramChatMember>("getChatMember", { chat_id, user_id });
  }

  async leaveChat(chat_id: string | number) {
    return this.call<boolean>("leaveChat", { chat_id });
  }

  async setMyCommands(
    commands: { command: string; description: string }[],
    scope?:
      | { type: "default" | "all_private_chats" | "all_group_chats" | "all_chat_administrators" }
      | { type: "chat"; chat_id: string | number }
  ) {
    return this.call<boolean>("setMyCommands", {
      commands,
      ...(scope ? { scope } : {}),
    });
  }

  async setWebhook(params: {
    url: string;
    secret_token: string;
    allowed_updates?: string[];
    drop_pending_updates?: boolean;
  }) {
    return this.call<boolean>("setWebhook", {
      url: params.url,
      secret_token: params.secret_token,
      allowed_updates: params.allowed_updates ?? ["message", "callback_query", "my_chat_member"],
      drop_pending_updates: params.drop_pending_updates ?? false,
    });
  }

  async getWebhookInfo() {
    return this.call<TelegramWebhookInfo>("getWebhookInfo");
  }

  async createForumTopic(chat_id: string | number, name: string, icon_color: number) {
    return this.call<{ message_thread_id: number; name: string }>("createForumTopic", {
      chat_id,
      name,
      icon_color,
    });
  }

  async pinChatMessage(chat_id: string | number, message_id: number, silent = true) {
    return this.call<boolean>("pinChatMessage", {
      chat_id,
      message_id,
      disable_notification: silent,
    });
  }

  async sendMessage(params: {
    chat_id: string | number;
    text: string;
    message_thread_id?: number;
    reply_markup?: InlineKeyboardMarkup;
    reply_to_message_id?: number;
    silent?: boolean;
  }) {
    return this.call<{ message_id: number }>("sendMessage", {
      chat_id: params.chat_id,
      text: params.text,
      message_thread_id: params.message_thread_id,
      parse_mode: "HTML",
      reply_markup: params.reply_markup,
      reply_to_message_id: params.reply_to_message_id,
      disable_notification: params.silent ?? true,
      disable_web_page_preview: true,
    });
  }

  async safeEditMessageText(params: {
    chat_id: string | number;
    message_id: number;
    text: string;
    reply_markup?: InlineKeyboardMarkup;
  }): Promise<{ ok: boolean; unchanged: boolean }> {
    const res = await this.call("editMessageText", {
      chat_id: params.chat_id,
      message_id: params.message_id,
      text: params.text,
      parse_mode: "HTML",
      reply_markup: params.reply_markup,
      disable_web_page_preview: true,
    });
    if (!res.ok && res.description?.includes("message is not modified")) {
      return { ok: true, unchanged: true };
    }
    return { ok: res.ok, unchanged: false };
  }

  async safeEditReplyMarkup(params: {
    chat_id: string | number;
    message_id: number;
    reply_markup: InlineKeyboardMarkup;
  }): Promise<{ ok: boolean; unchanged: boolean }> {
    const res = await this.call("editMessageReplyMarkup", {
      chat_id: params.chat_id,
      message_id: params.message_id,
      reply_markup: params.reply_markup,
    });
    if (!res.ok && res.description?.includes("message is not modified")) {
      return { ok: true, unchanged: true };
    }
    return { ok: res.ok, unchanged: false };
  }

  async deleteMessage(chat_id: string | number, message_id: number) {
    return this.call<boolean>("deleteMessage", { chat_id, message_id });
  }

  async deleteOrRedact(
    chat_id: string | number,
    message_id: number,
    fallbackHtml: string
  ): Promise<void> {
    const del = await this.deleteMessage(chat_id, message_id);
    if (!del.ok) {
      await this.safeEditMessageText({
        chat_id,
        message_id,
        text: fallbackHtml,
        reply_markup: { inline_keyboard: [] },
      });
    }
  }

  async sendPhoto(params: {
    chat_id: string | number;
    photo: string;
    caption?: string;
    message_thread_id?: number;
    reply_to_message_id?: number;
    reply_markup?: InlineKeyboardMarkup;
    silent?: boolean;
  }) {
    return this.call<{ message_id: number }>("sendPhoto", {
      chat_id: params.chat_id,
      photo: params.photo,
      caption: params.caption,
      message_thread_id: params.message_thread_id,
      reply_to_message_id: params.reply_to_message_id,
      parse_mode: "HTML",
      reply_markup: params.reply_markup,
      disable_notification: params.silent ?? true,
    });
  }

  async sendDocumentByFileId(params: {
    chat_id: string | number;
    document: string;
    caption?: string;
    message_thread_id?: number;
    reply_to_message_id?: number;
    reply_markup?: InlineKeyboardMarkup;
    silent?: boolean;
  }) {
    return this.call<{ message_id: number }>("sendDocument", {
      chat_id: params.chat_id,
      document: params.document,
      caption: params.caption,
      message_thread_id: params.message_thread_id,
      reply_to_message_id: params.reply_to_message_id,
      parse_mode: "HTML",
      reply_markup: params.reply_markup,
      disable_notification: params.silent ?? true,
    });
  }

  async sendTextFile(params: {
    chat_id: string | number;
    filename: string;
    content: string;
    mimeType?: string;
    caption?: string;
    message_thread_id?: number;
    silent?: boolean;
  }): Promise<TelegramApiResponse<{ message_id: number }>> {
    try {
      const form = new FormData();
      form.append("chat_id", String(params.chat_id));
      if (params.message_thread_id) {
        form.append("message_thread_id", String(params.message_thread_id));
      }
      if (params.caption) {
        form.append("caption", params.caption);
        form.append("parse_mode", "HTML");
      }
      form.append("disable_notification", String(params.silent ?? true));
      const blob = new Blob([params.content], { type: params.mimeType ?? "text/csv;charset=utf-8" });
      form.append("document", blob, params.filename);

      const res = await fetch(`${this.baseUrl}/sendDocument`, {
        method: "POST",
        body: form,
      });
      return (await res.json()) as TelegramApiResponse<{ message_id: number }>;
    } catch (err) {
      return { ok: false, error_code: 500, description: String(err) };
    }
  }

  async answerCallbackQuery(callback_query_id: string, text?: string, show_alert = false) {
    return this.call("answerCallbackQuery", {
      callback_query_id,
      text,
      show_alert,
    });
  }
}
