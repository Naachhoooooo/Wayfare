import { generateShortId, IdPrefix } from "./client";
import { MirrorMode, PendingActionRecord, PendingActionType } from "../types/domain";

export class ActionsRepo {
  constructor(private db: D1Database) {}

  async stagePendingAction(params: {
    prefix?: IdPrefix;
    actionType: PendingActionType;
    actorTelegramId: number;
    payload: Record<string, unknown>;
    ttlSeconds: number;
  }): Promise<string> {
    const token = generateShortId(params.prefix ?? "ACT");
    const expiresAt = Math.floor(Date.now() / 1000) + params.ttlSeconds;
    await this.db
      .prepare(
        `INSERT INTO pending_actions (token, action_type, actor_telegram_id, payload_json, expires_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(token, params.actionType, params.actorTelegramId, JSON.stringify(params.payload), expiresAt)
      .run();
    return token;
  }

  async getPendingAction(token: string): Promise<PendingActionRecord | null> {
    return this.db
      .prepare("SELECT token, action_type, actor_telegram_id, payload_json, expires_at FROM pending_actions WHERE token = ?")
      .bind(token)
      .first<PendingActionRecord>();
  }

  // Atomic TOCTOU-free consume
  async consumePendingAction(token: string, actorTelegramId: number): Promise<PendingActionRecord | null> {
    const nowSec = Math.floor(Date.now() / 1000);
    return this.db
      .prepare(
        `DELETE FROM pending_actions
         WHERE token = ? AND actor_telegram_id = ? AND expires_at >= ?
         RETURNING token, action_type, actor_telegram_id, payload_json, expires_at`
      )
      .bind(token, actorTelegramId, nowSec)
      .first<PendingActionRecord>();
  }

  async findLatestPendingMirrorPairForEvent(
    eventId: number,
    actorTelegramId: number
  ): Promise<PendingActionRecord | null> {
    const nowSec = Math.floor(Date.now() / 1000);
    const { results } = await this.db
      .prepare(
        `SELECT token, action_type, actor_telegram_id, payload_json, expires_at
         FROM pending_actions
         WHERE action_type = 'MIRROR_PAIR' AND actor_telegram_id = ? AND expires_at >= ?
         ORDER BY created_at DESC LIMIT 5`
      )
      .bind(actorTelegramId, nowSec)
      .all<PendingActionRecord>();

    for (const r of results) {
      try {
        const p = JSON.parse(r.payload_json) as { eventId?: number };
        if (p.eventId === eventId) return r;
      } catch {
        // skip malformed
      }
    }
    return null;
  }

  // Toggles pre-link mirror mode on M37 and refreshes TTL while keeping Select Group URL identical
  async togglePendingMirrorMode(
    token: string,
    actorTelegramId: number,
    refreshTtlSeconds: number
  ): Promise<{ eventId: number; eventTag: string; mode: MirrorMode } | null> {
    const existing = await this.getPendingAction(token);
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !existing ||
      existing.action_type !== "MIRROR_PAIR" ||
      existing.actor_telegram_id !== actorTelegramId ||
      existing.expires_at < nowSec
    ) {
      return null;
    }

    const payload = JSON.parse(existing.payload_json) as {
      eventId: number;
      eventTag: string;
      mode: MirrorMode;
    };
    const nextMode: MirrorMode = payload.mode === "READ_ONLY" ? "COLLAB" : "READ_ONLY";
    const updatedPayload = { ...payload, mode: nextMode };
    const nextExpires = nowSec + refreshTtlSeconds;

    await this.db
      .prepare("UPDATE pending_actions SET payload_json = ?, expires_at = ? WHERE token = ?")
      .bind(JSON.stringify(updatedPayload), nextExpires, token)
      .run();

    return updatedPayload;
  }

  async deletePendingAction(token: string): Promise<void> {
    await this.db.prepare("DELETE FROM pending_actions WHERE token = ?").bind(token).run();
  }

  async findActivePromptForSlot(
    chatId: string,
    threadId: number | undefined | null,
    actorTelegramId: number,
    types: readonly PendingActionType[] = [
      "LEDGER_CREATE_PROMPT",
      "LEDGER_BUDGET_PROMPT",
      "LEDGER_ENTRY_PROMPT",
      "BAL_PROMPT",
      "IOU_LENT_PROMPT",
      "REM_MANUAL_PROMPT",
      "TX_EDIT_PROMPT",
    ]
  ): Promise<PendingActionRecord | null> {
    const nowSec = Math.floor(Date.now() / 1000);
    const slotThreadId = threadId ?? 0;
    const placeholders = types.map(() => "?").join(", ");
    try {
      const { results } = await this.db
        .prepare(
          `SELECT token, action_type, actor_telegram_id, payload_json, expires_at
           FROM pending_actions
           WHERE action_type IN (${placeholders})
             AND actor_telegram_id = ? AND expires_at >= ?
           ORDER BY created_at DESC LIMIT 10`
        )
        .bind(...types, actorTelegramId, nowSec)
        .all<PendingActionRecord>();

      for (const r of results) {
        try {
          const p = JSON.parse(r.payload_json) as { chatId?: string; threadId?: number };
          if (String(p.chatId ?? "") === chatId && Number(p.threadId ?? 0) === slotThreadId) {
            return r;
          }
        } catch {
          // skip malformed
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  async clearPromptsForSlot(
    chatId: string,
    threadId: number | undefined | null,
    actorTelegramId: number,
    types: readonly PendingActionType[] = [
      "LEDGER_CREATE_PROMPT",
      "LEDGER_BUDGET_PROMPT",
      "LEDGER_ENTRY_PROMPT",
      "BAL_PROMPT",
      "IOU_LENT_PROMPT",
      "REM_MANUAL_PROMPT",
      "TX_EDIT_PROMPT",
    ]
  ): Promise<number[]> {
    const nowSec = Math.floor(Date.now() / 1000);
    const slotThreadId = threadId ?? 0;
    const clearedMsgIds: number[] = [];
    const placeholders = types.map(() => "?").join(", ");
    try {
      const { results } = await this.db
        .prepare(
          `SELECT token, payload_json
           FROM pending_actions
           WHERE action_type IN (${placeholders})
             AND actor_telegram_id = ? AND expires_at >= ?`
        )
        .bind(...types, actorTelegramId, nowSec)
        .all<{ token: string; payload_json: string }>();

      for (const r of results) {
        try {
          const p = JSON.parse(r.payload_json) as {
            chatId?: string;
            threadId?: number;
            promptMessageId?: number | null;
          };
          if (String(p.chatId ?? "") === chatId && Number(p.threadId ?? 0) === slotThreadId) {
            await this.deletePendingAction(r.token);
            if (p.promptMessageId) clearedMsgIds.push(p.promptMessageId);
          }
        } catch {
          // skip malformed
        }
      }
    } catch {
      // ignore
    }
    return clearedMsgIds;
  }

  async findActiveLedgerPromptForSlot(
    chatId: string,
    threadId: number | undefined | null,
    actorTelegramId: number
  ): Promise<PendingActionRecord | null> {
    return this.findActivePromptForSlot(chatId, threadId, actorTelegramId, [
      "LEDGER_CREATE_PROMPT",
      "LEDGER_BUDGET_PROMPT",
      "LEDGER_ENTRY_PROMPT",
    ]);
  }

  async clearLedgerPromptsForSlot(
    chatId: string,
    threadId: number | undefined | null,
    actorTelegramId: number
  ): Promise<number[]> {
    return this.clearPromptsForSlot(chatId, threadId, actorTelegramId, [
      "LEDGER_CREATE_PROMPT",
      "LEDGER_BUDGET_PROMPT",
      "LEDGER_ENTRY_PROMPT",
    ]);
  }
}
