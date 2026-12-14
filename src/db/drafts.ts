// Stateless Cloudflare Workers Interactive Transaction Drafts Repository
// Stores active 3-step recording sessions (Amount -> Purpose -> Payment Method) in D1
// with a 30-minute TTL and once-per-isolate schema guard for zero-downtime upgrades.

import { DRAFT_TTL_SECONDS } from "../config/constants";
import { Category, DraftScope, DraftStep, PaymentMethod, PaymentSource, TxDraftRecord } from "../types/domain";
import { generateShortId } from "./client";
import { ensureColumns } from "./schema";

const ensuredDbs = new WeakSet<D1Database>();

export class DraftsRepo {
  constructor(private db: D1Database) {}

  async ensureSchema(): Promise<void> {
    if (ensuredDbs.has(this.db)) return;
    await this.db.batch([
      this.db.prepare(
        `CREATE TABLE IF NOT EXISTS tx_drafts (
          token TEXT PRIMARY KEY,
          chat_id TEXT NOT NULL,
          thread_id INTEGER NOT NULL DEFAULT 0,
          actor_telegram_id INTEGER NOT NULL,
          scope TEXT NOT NULL CHECK (scope IN ('PERSONAL', 'EVENT')),
          event_id INTEGER,
          tracker_id INTEGER,
          step TEXT NOT NULL CHECK (step IN ('AMOUNT', 'PURPOSE', 'METHOD')),
          amount_paise INTEGER,
          purpose TEXT,
          category TEXT,
          payment_source TEXT NOT NULL DEFAULT 'PERSONAL' CHECK (payment_source IN ('PERSONAL', 'KITTY')),
          payment_method TEXT NOT NULL DEFAULT 'UPI' CHECK (payment_method IN ('UPI', 'CASH', 'CARD')),
          already_paid INTEGER NOT NULL DEFAULT 0,
          draft_message_id INTEGER,
          expires_at INTEGER NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
      ),
      this.db.prepare(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_drafts_slot
         ON tx_drafts(chat_id, thread_id, actor_telegram_id)`
      ),
      this.db.prepare(
        `CREATE INDEX IF NOT EXISTS idx_tx_drafts_expires
         ON tx_drafts(expires_at)`
      ),
    ]);
    await ensureColumns(this.db, "tx_drafts", [
      { name: "tracker_id", definition: "INTEGER" },
      { name: "already_paid", definition: "INTEGER NOT NULL DEFAULT 0" },
    ]);
    ensuredDbs.add(this.db);
  }

  async createOrReplaceDraft(params: {
    chatId: string;
    threadId?: number | null;
    actorTelegramId: number;
    scope: DraftScope;
    eventId?: number | null;
    trackerId?: number | null;
    step: DraftStep;
    amountPaise?: number | null;
    purpose?: string | null;
    category?: Category | null;
    paymentSource?: PaymentSource;
    paymentMethod?: PaymentMethod;
    alreadyPaid?: boolean;
    ttlSeconds?: number;
  }): Promise<{ draft: TxDraftRecord; supersededMessageId: number | null }> {
    await this.ensureSchema();
    const slotThreadId = params.threadId ?? 0;
    const prev = await this.db
      .prepare(
        `SELECT draft_message_id FROM tx_drafts
         WHERE chat_id = ? AND thread_id = ? AND actor_telegram_id = ?`
      )
      .bind(params.chatId, slotThreadId, params.actorTelegramId)
      .first<{ draft_message_id: number | null }>();

    const token = generateShortId("DFT");
    const nowSec = Math.floor(Date.now() / 1000);
    const expiresAt = nowSec + (params.ttlSeconds ?? DRAFT_TTL_SECONDS);
    const paymentSource = params.paymentSource ?? "PERSONAL";
    const paymentMethod = params.paymentMethod ?? "UPI";
    const alreadyPaidInt = params.scope === "PERSONAL" && params.alreadyPaid ? 1 : 0;

    await this.db.batch([
      this.db
        .prepare(
          `DELETE FROM tx_drafts
           WHERE chat_id = ? AND thread_id = ? AND actor_telegram_id = ?`
        )
        .bind(params.chatId, slotThreadId, params.actorTelegramId),
      this.db
        .prepare(
          `INSERT INTO tx_drafts (
             token, chat_id, thread_id, actor_telegram_id, scope, event_id, tracker_id, step,
             amount_paise, purpose, category, payment_source, payment_method, already_paid,
             draft_message_id, expires_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
        )
        .bind(
          token,
          params.chatId,
          slotThreadId,
          params.actorTelegramId,
          params.scope,
          params.eventId ?? null,
          params.trackerId ?? null,
          params.step,
          params.amountPaise ?? null,
          params.purpose ?? null,
          params.category ?? null,
          paymentSource,
          paymentMethod,
          alreadyPaidInt,
          expiresAt
        ),
    ]);

    return {
      draft: {
        token,
        chat_id: params.chatId,
        thread_id: slotThreadId,
        actor_telegram_id: params.actorTelegramId,
        scope: params.scope,
        event_id: params.eventId ?? null,
        tracker_id: params.trackerId ?? null,
        step: params.step,
        amount_paise: params.amountPaise ?? null,
        purpose: params.purpose ?? null,
        category: params.category ?? null,
        payment_source: paymentSource,
        payment_method: paymentMethod,
        already_paid: alreadyPaidInt,
        draft_message_id: null,
        expires_at: expiresAt,
      },
      supersededMessageId: prev?.draft_message_id ?? null,
    };
  }

  async setDraftMessageId(token: string, messageId: number): Promise<void> {
    await this.ensureSchema();
    await this.db
      .prepare("UPDATE tx_drafts SET draft_message_id = ?, updated_at = CURRENT_TIMESTAMP WHERE token = ?")
      .bind(messageId, token)
      .run();
  }

  // Fast indexed read — zero D1 writes when no active draft exists (critical for Group banter)
  async getActiveForSlot(
    chatId: string,
    threadId: number | undefined | null,
    actorTelegramId: number
  ): Promise<TxDraftRecord | null> {
    const nowSec = Math.floor(Date.now() / 1000);
    const slotThreadId = threadId ?? 0;
    try {
      return await this.db
        .prepare(
          `SELECT *
           FROM tx_drafts
           WHERE chat_id = ? AND thread_id = ? AND actor_telegram_id = ? AND expires_at >= ?
           LIMIT 1`
        )
        .bind(chatId, slotThreadId, actorTelegramId, nowSec)
        .first<TxDraftRecord>();
    } catch {
      // Table not created yet -> definitely no active draft (0 writes!)
      return null;
    }
  }

  async getByToken(token: string): Promise<TxDraftRecord | null> {
    await this.ensureSchema();
    const nowSec = Math.floor(Date.now() / 1000);
    return this.db
      .prepare(
        `SELECT *
         FROM tx_drafts
         WHERE token = ? AND expires_at >= ?`
      )
      .bind(token, nowSec)
      .first<TxDraftRecord>();
  }

  async updateDraft(
    token: string,
    actorTelegramId: number,
    patch: {
      step: DraftStep;
      amountPaise?: number | null;
      purpose?: string | null;
      category?: Category | null;
      trackerId?: number | null;
      paymentSource?: PaymentSource;
      paymentMethod?: PaymentMethod;
      alreadyPaid?: boolean;
    }
  ): Promise<TxDraftRecord | null> {
    await this.ensureSchema();
    const existing = await this.getByToken(token);
    if (!existing || existing.actor_telegram_id !== actorTelegramId) return null;

    const nextAmount = patch.amountPaise !== undefined ? patch.amountPaise : existing.amount_paise;
    const nextPurpose = patch.purpose !== undefined ? patch.purpose : existing.purpose;
    const nextCategory = patch.category !== undefined ? patch.category : existing.category;
    const nextTrackerId =
      patch.trackerId !== undefined ? patch.trackerId : (existing.tracker_id ?? null);
    const nextSource = patch.paymentSource ?? existing.payment_source;
    const nextMethod = patch.paymentMethod ?? existing.payment_method;
    const nextAlreadyPaid =
      patch.alreadyPaid !== undefined
        ? (existing.scope === "PERSONAL" && patch.alreadyPaid ? 1 : 0)
        : Number(existing.already_paid ?? 0);
    const nextExpires = Math.floor(Date.now() / 1000) + DRAFT_TTL_SECONDS;

    await this.db
      .prepare(
        `UPDATE tx_drafts
         SET step = ?, amount_paise = ?, purpose = ?, category = ?, tracker_id = ?,
             payment_source = ?, payment_method = ?, already_paid = ?, expires_at = ?, updated_at = CURRENT_TIMESTAMP
         WHERE token = ? AND actor_telegram_id = ?`
      )
      .bind(
        patch.step,
        nextAmount,
        nextPurpose,
        nextCategory,
        nextTrackerId,
        nextSource,
        nextMethod,
        nextAlreadyPaid,
        nextExpires,
        token,
        actorTelegramId
      )
      .run();

    return {
      ...existing,
      step: patch.step,
      amount_paise: nextAmount,
      purpose: nextPurpose,
      category: nextCategory,
      tracker_id: nextTrackerId,
      payment_source: nextSource,
      payment_method: nextMethod,
      already_paid: nextAlreadyPaid,
      expires_at: nextExpires,
    };
  }

  async updateTrackerId(
    token: string,
    actorTelegramId: number,
    trackerId: number | null
  ): Promise<TxDraftRecord | null> {
    const existing = await this.getByToken(token);
    if (!existing || existing.actor_telegram_id !== actorTelegramId) return null;
    return this.updateDraft(token, actorTelegramId, {
      step: existing.step,
      trackerId,
    });
  }

  async toggleAlreadyPaid(
    token: string,
    actorTelegramId: number
  ): Promise<TxDraftRecord | null> {
    const existing = await this.getByToken(token);
    if (!existing || existing.actor_telegram_id !== actorTelegramId || existing.scope !== "PERSONAL") {
      return null;
    }
    return this.updateDraft(token, actorTelegramId, {
      step: existing.step,
      alreadyPaid: Number(existing.already_paid ?? 0) !== 1,
    });
  }

  // Atomic TOCTOU-free consume on final commit
  async consumeDraft(token: string, actorTelegramId: number): Promise<TxDraftRecord | null> {
    await this.ensureSchema();
    const nowSec = Math.floor(Date.now() / 1000);
    return this.db
      .prepare(
        `DELETE FROM tx_drafts
         WHERE token = ? AND actor_telegram_id = ? AND expires_at >= ?
         RETURNING *`
      )
      .bind(token, actorTelegramId, nowSec)
      .first<TxDraftRecord>();
  }

  // Restores a previously consumed draft if final persistence throws a transient error,
  // so the user can retry tapping UPI / Cash / Card without losing their entry.
  async restoreDraft(draft: TxDraftRecord): Promise<void> {
    await this.ensureSchema();
    const refreshedExpiry = Math.max(
      draft.expires_at,
      Math.floor(Date.now() / 1000) + DRAFT_TTL_SECONDS
    );
    await this.db.batch([
      this.db
        .prepare(
          `DELETE FROM tx_drafts
           WHERE chat_id = ? AND thread_id = ? AND actor_telegram_id = ?`
        )
        .bind(draft.chat_id, draft.thread_id, draft.actor_telegram_id),
      this.db
        .prepare(
          `INSERT INTO tx_drafts (
             token, chat_id, thread_id, actor_telegram_id, scope, event_id, tracker_id, step,
             amount_paise, purpose, category, payment_source, payment_method, already_paid,
             draft_message_id, expires_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          draft.token,
          draft.chat_id,
          draft.thread_id,
          draft.actor_telegram_id,
          draft.scope,
          draft.event_id ?? null,
          draft.tracker_id ?? null,
          draft.step,
          draft.amount_paise ?? null,
          draft.purpose ?? null,
          draft.category ?? null,
          draft.payment_source,
          draft.payment_method,
          Number(draft.already_paid ?? 0),
          draft.draft_message_id ?? null,
          refreshedExpiry
        ),
    ]);
  }

  async deleteDraft(token: string, actorTelegramId?: number): Promise<void> {
    await this.ensureSchema();
    if (actorTelegramId !== undefined) {
      await this.db
        .prepare("DELETE FROM tx_drafts WHERE token = ? AND actor_telegram_id = ?")
        .bind(token, actorTelegramId)
        .run();
    } else {
      await this.db.prepare("DELETE FROM tx_drafts WHERE token = ?").bind(token).run();
    }
  }
}
