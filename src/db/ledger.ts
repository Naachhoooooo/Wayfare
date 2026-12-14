import { generateShortId } from "./client";
import { ColumnSpec, ensureColumns, isMissingColumnError } from "./schema";
import { TrackersRepo } from "./trackers";
import { splitEvenlyPaise } from "../domain/splitter";
import {
  ApprovalStatus,
  Category,
  KittyMethod,
  ParticipantNet,
  PaymentMethod,
  PaymentSource,
  PoolSummary,
  ReceiptKind,
  SplitAllocation,
  SplitMode,
} from "../types/domain";
import { CsvTxRow } from "../domain/csv";

export interface TxRecord {
  id: string;
  event_id: number | null;
  event_tag: string | null;
  tracker_id?: number | null;
  tracker_tag?: string | null;
  paid_by_participant_id: number | null;
  payer_label: string | null;
  created_by_user_id: number;
  creator_first_name: string;
  creator_username: string | null;
  payment_source: PaymentSource;
  payment_method: PaymentMethod;
  amount_paise: number;
  category: Category;
  description: string;
  is_personal: number;
  already_paid?: number;
  split_mode: SplitMode;
  expense_date: string;
  approval_status: ApprovalStatus;
  parent_tx_id: string | null;
  receipt_file_id: string | null;
  receipt_kind: ReceiptKind | null;
  receipt_topic_msg_id: number | null;
  mirror_receipt_msg_id: number | null;
  last_mirror_rcpt_at: number | null;
  source_chat_id: string | null;
  source_thread_id: number | null;
  source_message_id: number | null;
  mirror_message_id: number | null;
  is_active: number;
  created_at: string;
}

export interface DepositRecord {
  id: string;
  event_id: number;
  event_tag: string;
  participant_id: number;
  depositor_label: string;
  payment_method: KittyMethod;
  amount_paise: number;
  source_message_id: number | null;
  mirror_message_id: number | null;
  is_active: number;
}

export interface KittySwapRecord {
  id: string;
  event_id: number;
  event_tag: string;
  from_method: KittyMethod;
  to_method: KittyMethod;
  amount_paise: number;
  source_message_id: number | null;
  mirror_message_id: number | null;
  is_active: number;
}

export interface AdjustmentRecord {
  id: string;
  event_id: number;
  event_tag: string;
  delta_paise: number;
  actual_delta_paise: number;
  previous_budget_paise: number;
  new_budget_paise: number;
  source_message_id: number | null;
  mirror_message_id: number | null;
  is_active: number;
}

const ensuredLedgerDbs = new WeakSet<D1Database>();

const TRANSACTION_EVOLUTION_COLUMNS: readonly ColumnSpec[] = [
  { name: "tracker_id", definition: "INTEGER" },
  { name: "already_paid", definition: "INTEGER NOT NULL DEFAULT 0" },
  { name: "split_mode", definition: "TEXT NOT NULL DEFAULT 'ALL'" },
  { name: "approval_status", definition: "TEXT NOT NULL DEFAULT 'APPROVED'" },
  { name: "parent_tx_id", definition: "TEXT" },
  { name: "receipt_file_id", definition: "TEXT" },
  { name: "receipt_kind", definition: "TEXT" },
  { name: "receipt_topic_msg_id", definition: "INTEGER" },
  { name: "mirror_receipt_msg_id", definition: "INTEGER" },
  { name: "last_mirror_rcpt_at", definition: "INTEGER" },
  { name: "source_chat_id", definition: "TEXT" },
  { name: "source_thread_id", definition: "INTEGER" },
  { name: "source_message_id", definition: "INTEGER" },
  { name: "mirror_message_id", definition: "INTEGER" },
];

export class LedgerRepo {
  constructor(private db: D1Database) {}

  async ensureSchema(force = false): Promise<void> {
    if (!force && ensuredLedgerDbs.has(this.db)) return;
    await new TrackersRepo(this.db).ensureSchema(force);
    await ensureColumns(this.db, "transactions", TRANSACTION_EVOLUTION_COLUMNS);
    ensuredLedgerDbs.add(this.db);
  }

  async recordExpenseAtomic(params: {
    eventId: number | null;
    trackerId?: number | null;
    paidByParticipantId: number | null;
    createdByUserId: number;
    paymentSource: PaymentSource;
    paymentMethod: PaymentMethod;
    amountPaise: number;
    category: Category;
    description: string;
    isPersonal: boolean;
    alreadyPaid?: boolean;
    splitMode?: SplitMode;
    expenseDate: string;
    approvalStatus?: ApprovalStatus;
    splitParticipantIds: number[];
    sourceChatId: string;
    sourceThreadId?: number;
    parentTxId?: string | null;
  }): Promise<{ txId: string; splits: SplitAllocation[] }> {
    await this.ensureSchema();
    const txId = generateShortId("TX");
    const status = params.approvalStatus ?? "APPROVED";
    const splitMode: SplitMode = params.splitMode ?? "ALL";
    const alreadyPaidInt = params.isPersonal && params.alreadyPaid ? 1 : 0;
    const stmts: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO transactions (
             id, event_id, tracker_id, paid_by_participant_id, created_by_user_id,
             payment_source, payment_method, amount_paise, category, description,
             is_personal, already_paid, split_mode, expense_date, approval_status, parent_tx_id,
             source_chat_id, source_thread_id, is_active
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .bind(
          txId,
          params.eventId,
          params.trackerId ?? null,
          params.paidByParticipantId,
          params.createdByUserId,
          params.paymentSource,
          params.paymentMethod,
          params.amountPaise,
          params.category,
          params.description,
          params.isPersonal ? 1 : 0,
          alreadyPaidInt,
          splitMode,
          params.expenseDate,
          status,
          params.parentTxId ?? null,
          params.sourceChatId,
          params.sourceThreadId ?? null
        ),
    ];

    let splits: SplitAllocation[] = [];
    if (!params.isPersonal) {
      if (params.splitParticipantIds.length === 0) {
        throw new Error("Event expense requires at least 1 split participant");
      }
      const seed = txId.charCodeAt(3) + txId.charCodeAt(4);
      splits = splitEvenlyPaise(params.amountPaise, params.splitParticipantIds, seed);
      for (const s of splits) {
        stmts.push(
          this.db
            .prepare("INSERT INTO transaction_splits (transaction_id, participant_id, amount_paise) VALUES (?, ?, ?)")
            .bind(txId, s.participantId, s.amountPaise)
        );
      }
      if (params.eventId && status === "APPROVED") {
        stmts.push(
          this.db
            .prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?")
            .bind(params.eventId)
        );
      }
    }

    try {
      await this.db.batch(stmts);
    } catch (err) {
      if (isMissingColumnError(err)) {
        await this.ensureSchema(true);
        await this.db.batch(stmts);
      } else {
        throw err;
      }
    }
    return { txId, splits };
  }

  async setTransactionMessages(txId: string, sourceMsgId: number | null, mirrorMsgId?: number | null): Promise<void> {
    if (mirrorMsgId !== undefined) {
      await this.db
        .prepare("UPDATE transactions SET source_message_id = COALESCE(?, source_message_id), mirror_message_id = ? WHERE id = ?")
        .bind(sourceMsgId, mirrorMsgId, txId)
        .run();
    } else if (sourceMsgId !== null) {
      await this.db
        .prepare("UPDATE transactions SET source_message_id = ? WHERE id = ?")
        .bind(sourceMsgId, txId)
        .run();
    }
  }

  async getTransaction(txId: string): Promise<TxRecord | null> {
    await this.ensureSchema();
    return this.db
      .prepare(
        `SELECT t.*, e.tag as event_tag, pt.tag as tracker_tag, ep.display_name as payer_label,
                u.first_name as creator_first_name, u.username as creator_username
         FROM transactions t
         JOIN users u ON t.created_by_user_id = u.id
         LEFT JOIN events e ON t.event_id = e.id
         LEFT JOIN personal_trackers pt ON t.tracker_id = pt.id
         LEFT JOIN event_participants ep ON t.paid_by_participant_id = ep.id
         WHERE t.id = ?`
      )
      .bind(txId)
      .first<TxRecord>();
  }

  async getTransactionSplits(
    txId: string
  ): Promise<{ participant_id: number; display_name: string; amount_paise: number }[]> {
    const { results } = await this.db
      .prepare(
        `SELECT ts.participant_id, ep.display_name, ts.amount_paise
         FROM transaction_splits ts
         JOIN event_participants ep ON ts.participant_id = ep.id
         WHERE ts.transaction_id = ?
         ORDER BY ts.amount_paise DESC, ep.id ASC`
      )
      .bind(txId)
      .all<{ participant_id: number; display_name: string; amount_paise: number }>();
    return results;
  }

  async updateTransactionCategory(txId: string, category: Category): Promise<void> {
    await this.db.prepare("UPDATE transactions SET category = ? WHERE id = ?").bind(category, txId).run();
  }

  async updatePersonalTracker(txId: string, trackerId: number | null): Promise<boolean> {
    await this.ensureSchema();
    const res = await this.db
      .prepare("UPDATE transactions SET tracker_id = ? WHERE id = ? AND is_personal = 1 AND is_active = 1")
      .bind(trackerId, txId)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  async setMirrorMessageId(txId: string, mirrorMsgId: number | null): Promise<void> {
    await this.ensureSchema();
    await this.db
      .prepare("UPDATE transactions SET mirror_message_id = ? WHERE id = ?")
      .bind(mirrorMsgId, txId)
      .run();
  }

  async togglePersonalPaymentMethod(txId: string): Promise<PaymentMethod | null> {
    await this.ensureSchema();
    const row = await this.db
      .prepare(
        `UPDATE transactions
         SET payment_method = CASE
           WHEN payment_method = 'UPI' THEN 'CASH'
           WHEN payment_method = 'CASH' THEN 'CARD'
           ELSE 'UPI'
         END
         WHERE id = ? AND is_personal = 1
         RETURNING payment_method`
      )
      .bind(txId)
      .first<{ payment_method: PaymentMethod }>();
    return row?.payment_method ?? null;
  }

  async togglePersonalAlreadyPaid(txId: string): Promise<boolean | null> {
    await this.ensureSchema();
    const row = await this.db
      .prepare(
        `UPDATE transactions
         SET already_paid = CASE WHEN COALESCE(already_paid, 0) = 1 THEN 0 ELSE 1 END
         WHERE id = ? AND is_personal = 1 AND is_active = 1
         RETURNING already_paid`
      )
      .bind(txId)
      .first<{ already_paid: number }>();
    return row ? row.already_paid === 1 : null;
  }

  async updateTransactionFields(
    txId: string,
    patch: {
      amountPaise?: number;
      description?: string;
      category?: Category;
      paymentMethod?: PaymentMethod;
      paymentSource?: PaymentSource;
      paidByParticipantId?: number | null;
      trackerId?: number | null;
      alreadyPaid?: boolean;
    }
  ): Promise<TxRecord | null> {
    await this.ensureSchema();
    const existing = await this.getTransaction(txId);
    if (!existing) return null;

    const nextAmount = patch.amountPaise !== undefined ? patch.amountPaise : existing.amount_paise;
    const nextDesc = patch.description !== undefined ? patch.description : existing.description;
    const nextCat = patch.category !== undefined ? patch.category : existing.category;
    const nextMethod = patch.paymentMethod !== undefined ? patch.paymentMethod : existing.payment_method;
    const nextSource = patch.paymentSource !== undefined ? patch.paymentSource : existing.payment_source;
    const nextPayer =
      patch.paidByParticipantId !== undefined
        ? patch.paidByParticipantId
        : existing.paid_by_participant_id;
    const nextTracker =
      patch.trackerId !== undefined ? patch.trackerId : (existing.tracker_id ?? null);
    const nextAlreadyPaid =
      patch.alreadyPaid !== undefined
        ? (existing.is_personal === 1 && patch.alreadyPaid ? 1 : 0)
        : Number(existing.already_paid ?? 0);

    const stmts: D1PreparedStatement[] = [
      this.db
        .prepare(
          `UPDATE transactions
           SET amount_paise = ?, description = ?, category = ?, payment_method = ?,
               payment_source = ?, paid_by_participant_id = ?, tracker_id = ?, already_paid = ?
           WHERE id = ?`
        )
        .bind(
          nextAmount,
          nextDesc,
          nextCat,
          nextMethod,
          nextSource,
          nextPayer,
          nextTracker,
          nextAlreadyPaid,
          txId
        ),
    ];

    const amountChanged = nextAmount !== existing.amount_paise;
    const financialChanged =
      amountChanged ||
      nextSource !== existing.payment_source ||
      nextPayer !== existing.paid_by_participant_id;

    if (existing.is_personal === 0 && amountChanged) {
      const existingSplits = await this.getTransactionSplits(txId);
      const splitIds = existingSplits.map((s) => s.participant_id);
      if (splitIds.length > 0) {
        const seed = txId.charCodeAt(3) + txId.charCodeAt(4);
        const recalculated = splitEvenlyPaise(nextAmount, splitIds, seed);
        stmts.push(
          this.db.prepare("DELETE FROM transaction_splits WHERE transaction_id = ?").bind(txId)
        );
        for (const s of recalculated) {
          stmts.push(
            this.db
              .prepare("INSERT INTO transaction_splits (transaction_id, participant_id, amount_paise) VALUES (?, ?, ?)")
              .bind(txId, s.participantId, s.amountPaise)
          );
        }
      }
    }

    if (existing.event_id && existing.approval_status === "APPROVED" && financialChanged) {
      stmts.push(
        this.db
          .prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?")
          .bind(existing.event_id)
      );
    }

    await this.db.batch(stmts);
    return this.getTransaction(txId);
  }

  async updateTripPayer(txId: string, eventId: number, participantId: number, isApproved: boolean): Promise<void> {
    const stmts: D1PreparedStatement[] = [
      this.db
        .prepare("UPDATE transactions SET paid_by_participant_id = ?, payment_source = 'PERSONAL' WHERE id = ?")
        .bind(participantId, txId),
    ];
    if (isApproved) {
      stmts.push(this.db.prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?").bind(eventId));
    }
    await this.db.batch(stmts);
  }

  async cycleTripSource(
    txId: string,
    eventId: number,
    nextSource: PaymentSource,
    nextMethod: PaymentMethod,
    isApproved: boolean
  ): Promise<void> {
    const stmts: D1PreparedStatement[] = [
      this.db
        .prepare("UPDATE transactions SET payment_source = ?, payment_method = ? WHERE id = ?")
        .bind(nextSource, nextMethod, txId),
    ];
    if (isApproved) {
      stmts.push(this.db.prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?").bind(eventId));
    }
    await this.db.batch(stmts);
  }

  async approvePendingTransaction(txId: string, eventId: number): Promise<boolean> {
    const res = await this.db.batch([
      this.db
        .prepare("UPDATE transactions SET approval_status = 'APPROVED' WHERE id = ? AND approval_status = 'PENDING'")
        .bind(txId),
      this.db
        .prepare(
          `UPDATE event_participants
           SET is_active = 1
           WHERE event_id = ? AND is_active = 0
             AND (
               id IN (SELECT paid_by_participant_id FROM transactions WHERE id = ?)
               OR id IN (SELECT participant_id FROM transaction_splits WHERE transaction_id = ?)
             )`
        )
        .bind(eventId, txId, txId),
      this.db.prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?").bind(eventId),
    ]);
    return (res[0].meta.changes ?? 0) > 0;
  }

  async rejectPendingTransaction(txId: string): Promise<boolean> {
    const res = await this.db
      .prepare("UPDATE transactions SET approval_status = 'REJECTED', is_active = 0 WHERE id = ? AND approval_status = 'PENDING'")
      .bind(txId)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  async setTransactionActive(txId: string, eventId: number | null, active: boolean): Promise<void> {
    const stmts: D1PreparedStatement[] = [
      this.db.prepare("UPDATE transactions SET is_active = ? WHERE id = ?").bind(active ? 1 : 0, txId),
    ];
    if (eventId) {
      stmts.push(this.db.prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?").bind(eventId));
    }
    await this.db.batch(stmts);
  }

  // Splits a kitty transaction that exceeded bucket liquidity into reduced kitty portion + out-of-pocket companion tx
  async splitShortfallAtomic(params: {
    originalTx: TxRecord;
    kittyPortionPaise: number;
    shortfallPaise: number;
    coverParticipantId: number;
    splitParticipantIds: number[];
  }): Promise<{ companionTxId: string; kittyUpdated: boolean }> {
    const { originalTx, kittyPortionPaise, shortfallPaise, coverParticipantId, splitParticipantIds } = params;
    const eventId = originalTx.event_id!;

    // If bucket was already <= 0 before this tx, simply convert entire tx to Out-of-Pocket by coverParticipantId
    if (kittyPortionPaise <= 0) {
      await this.db.batch([
        this.db
          .prepare(
            "UPDATE transactions SET payment_source = 'PERSONAL', paid_by_participant_id = ? WHERE id = ?"
          )
          .bind(coverParticipantId, originalTx.id),
        this.db.prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?").bind(eventId),
      ]);
      return { companionTxId: originalTx.id, kittyUpdated: false };
    }

    const companionTxId = generateShortId("TX");
    const kittySplits = splitEvenlyPaise(kittyPortionPaise, splitParticipantIds, originalTx.id.charCodeAt(3));
    const oopSplits = splitEvenlyPaise(shortfallPaise, splitParticipantIds, companionTxId.charCodeAt(3));

    const stmts: D1PreparedStatement[] = [
      this.db.prepare("UPDATE transactions SET amount_paise = ? WHERE id = ?").bind(kittyPortionPaise, originalTx.id),
      this.db.prepare("DELETE FROM transaction_splits WHERE transaction_id = ?").bind(originalTx.id),
      ...kittySplits.map((s) =>
        this.db
          .prepare("INSERT INTO transaction_splits (transaction_id, participant_id, amount_paise) VALUES (?, ?, ?)")
          .bind(originalTx.id, s.participantId, s.amountPaise)
      ),
      this.db
        .prepare(
          `INSERT INTO transactions (
             id, event_id, paid_by_participant_id, created_by_user_id,
             payment_source, payment_method, amount_paise, category, description,
             is_personal, split_mode, expense_date, approval_status, parent_tx_id,
             source_chat_id, source_thread_id, is_active
           ) VALUES (?, ?, ?, ?, 'PERSONAL', ?, ?, ?, ?, 0, ?, ?, 'APPROVED', ?, ?, ?, 1)`
        )
        .bind(
          companionTxId,
          eventId,
          coverParticipantId,
          originalTx.created_by_user_id,
          originalTx.payment_method,
          shortfallPaise,
          originalTx.category,
          `${originalTx.description} (shortfall)`,
          originalTx.split_mode ?? "ALL",
          originalTx.expense_date,
          originalTx.id,
          originalTx.source_chat_id,
          originalTx.source_thread_id
        ),
      ...oopSplits.map((s) =>
        this.db
          .prepare("INSERT INTO transaction_splits (transaction_id, participant_id, amount_paise) VALUES (?, ?, ?)")
          .bind(companionTxId, s.participantId, s.amountPaise)
      ),
      this.db.prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?").bind(eventId),
    ];

    await this.db.batch(stmts);
    return { companionTxId, kittyUpdated: true };
  }

  async attachReceipt(params: {
    txId: string;
    fileId: string;
    kind: ReceiptKind;
    receiptTopicMsgId: number;
    mirrorReceiptMsgId?: number | null;
  }): Promise<void> {
    await this.db
      .prepare(
        `UPDATE transactions
         SET receipt_file_id = ?, receipt_kind = ?, receipt_topic_msg_id = ?,
             mirror_receipt_msg_id = COALESCE(?, mirror_receipt_msg_id)
         WHERE id = ?`
      )
      .bind(
        params.fileId,
        params.kind,
        params.receiptTopicMsgId,
        params.mirrorReceiptMsgId ?? null,
        params.txId
      )
      .run();
  }

  async recordMirrorReceiptPopup(txId: string, mirrorReceiptMsgId: number | null, nowSec: number): Promise<void> {
    await this.db
      .prepare(
        `UPDATE transactions
         SET mirror_receipt_msg_id = COALESCE(?, mirror_receipt_msg_id),
             last_mirror_rcpt_at = ?
         WHERE id = ?`
      )
      .bind(mirrorReceiptMsgId, nowSec, txId)
      .run();
  }

  // ==========================================
  // Kitty Deposits, Swaps & Caps
  // ==========================================
  async recordDeposit(
    eventId: number,
    participantId: number,
    paymentMethod: KittyMethod,
    amountPaise: number
  ): Promise<string> {
    const depId = generateShortId("DEP");
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO pool_deposits (id, event_id, participant_id, payment_method, amount_paise, is_active)
           VALUES (?, ?, ?, ?, ?, 1)`
        )
        .bind(depId, eventId, participantId, paymentMethod, amountPaise),
      this.db.prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?").bind(eventId),
    ]);
    return depId;
  }

  async setDepositMessages(depId: string, sourceMsgId: number | null, mirrorMsgId?: number | null): Promise<void> {
    await this.db
      .prepare("UPDATE pool_deposits SET source_message_id = COALESCE(?, source_message_id), mirror_message_id = COALESCE(?, mirror_message_id) WHERE id = ?")
      .bind(sourceMsgId, mirrorMsgId ?? null, depId)
      .run();
  }

  async getDeposit(depId: string): Promise<DepositRecord | null> {
    return this.db
      .prepare(
        `SELECT d.id, d.event_id, e.tag as event_tag, d.participant_id,
                ep.display_name as depositor_label, d.payment_method,
                d.amount_paise, d.source_message_id, d.mirror_message_id, d.is_active
         FROM pool_deposits d
         JOIN events e ON d.event_id = e.id
         JOIN event_participants ep ON d.participant_id = ep.id
         WHERE d.id = ?`
      )
      .bind(depId)
      .first<DepositRecord>();
  }

  async toggleDepositMethod(depId: string): Promise<KittyMethod | null> {
    const row = await this.db
      .prepare(
        `UPDATE pool_deposits
         SET payment_method = CASE WHEN payment_method = 'UPI' THEN 'CASH' ELSE 'UPI' END
         WHERE id = ?
         RETURNING payment_method`
      )
      .bind(depId)
      .first<{ payment_method: KittyMethod }>();
    return row?.payment_method ?? null;
  }

  async setDepositActive(depId: string, eventId: number, active: boolean): Promise<void> {
    await this.db.batch([
      this.db.prepare("UPDATE pool_deposits SET is_active = ? WHERE id = ?").bind(active ? 1 : 0, depId),
      this.db.prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?").bind(eventId),
    ]);
  }

  async recordKittySwap(
    eventId: number,
    fromMethod: KittyMethod,
    toMethod: KittyMethod,
    amountPaise: number
  ): Promise<string> {
    const swapId = generateShortId("SWP");
    await this.db
      .prepare(
        `INSERT INTO kitty_swaps (id, event_id, from_method, to_method, amount_paise, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`
      )
      .bind(swapId, eventId, fromMethod, toMethod, amountPaise)
      .run();
    return swapId;
  }

  async setSwapMessages(swapId: string, sourceMsgId: number | null, mirrorMsgId?: number | null): Promise<void> {
    await this.db
      .prepare("UPDATE kitty_swaps SET source_message_id = COALESCE(?, source_message_id), mirror_message_id = COALESCE(?, mirror_message_id) WHERE id = ?")
      .bind(sourceMsgId, mirrorMsgId ?? null, swapId)
      .run();
  }

  async getKittySwap(swapId: string): Promise<KittySwapRecord | null> {
    return this.db
      .prepare(
        `SELECT s.*, e.tag as event_tag
         FROM kitty_swaps s
         JOIN events e ON s.event_id = e.id
         WHERE s.id = ?`
      )
      .bind(swapId)
      .first<KittySwapRecord>();
  }

  async setKittySwapActive(swapId: string, active: boolean): Promise<void> {
    await this.db.prepare("UPDATE kitty_swaps SET is_active = ? WHERE id = ?").bind(active ? 1 : 0, swapId).run();
  }

  async applyBudgetAdjustment(eventId: number, targetCapPaise: number): Promise<AdjustmentRecord> {
    const evt = await this.db
      .prepare("SELECT tag, target_budget_paise FROM events WHERE id = ?")
      .bind(eventId)
      .first<{ tag: string; target_budget_paise: number }>();
    if (!evt) throw new Error("Event not found");

    const adjId = generateShortId("ADJ");
    const prev = evt.target_budget_paise;
    const next = Math.max(0, targetCapPaise);
    const delta = next - prev;

    await this.db.batch([
      this.db.prepare("UPDATE events SET target_budget_paise = ? WHERE id = ?").bind(next, eventId),
      this.db
        .prepare(
          `INSERT INTO budget_adjustments
           (id, event_id, delta_paise, actual_delta_paise, previous_budget_paise, new_budget_paise, is_active)
           VALUES (?, ?, ?, ?, ?, ?, 1)`
        )
        .bind(adjId, eventId, delta, delta, prev, next),
    ]);

    return {
      id: adjId,
      event_id: eventId,
      event_tag: evt.tag,
      delta_paise: delta,
      actual_delta_paise: delta,
      previous_budget_paise: prev,
      new_budget_paise: next,
      source_message_id: null,
      mirror_message_id: null,
      is_active: 1,
    };
  }

  async setAdjustmentMessages(adjId: string, sourceMsgId: number | null, mirrorMsgId?: number | null): Promise<void> {
    await this.db
      .prepare("UPDATE budget_adjustments SET source_message_id = COALESCE(?, source_message_id), mirror_message_id = COALESCE(?, mirror_message_id) WHERE id = ?")
      .bind(sourceMsgId, mirrorMsgId ?? null, adjId)
      .run();
  }

  async getBudgetAdjustment(adjId: string): Promise<AdjustmentRecord | null> {
    return this.db
      .prepare(
        `SELECT a.*, e.tag as event_tag
         FROM budget_adjustments a
         JOIN events e ON a.event_id = e.id
         WHERE a.id = ?`
      )
      .bind(adjId)
      .first<AdjustmentRecord>();
  }

  async toggleBudgetAdjustment(adj: AdjustmentRecord, active: boolean): Promise<number> {
    if ((adj.is_active === 1) === active) {
      const curr = await this.db
        .prepare("SELECT target_budget_paise FROM events WHERE id = ?")
        .bind(adj.event_id)
        .first<{ target_budget_paise: number }>();
      return curr?.target_budget_paise ?? adj.new_budget_paise;
    }
    const signedDelta = active ? adj.actual_delta_paise : -adj.actual_delta_paise;
    await this.db.batch([
      this.db
        .prepare("UPDATE events SET target_budget_paise = MAX(0, target_budget_paise + ?) WHERE id = ?")
        .bind(signedDelta, adj.event_id),
      this.db.prepare("UPDATE budget_adjustments SET is_active = ? WHERE id = ?").bind(active ? 1 : 0, adj.id),
    ]);
    const updated = await this.db
      .prepare("SELECT target_budget_paise FROM events WHERE id = ?")
      .bind(adj.event_id)
      .first<{ target_budget_paise: number }>();
    return updated?.target_budget_paise ?? 0;
  }

  // ==========================================
  // Dual-Bucket Pool Summary & Double-Entry Net Balances (ZERO UNIONs!)
  // ==========================================
  async getPoolSummary(eventId: number): Promise<PoolSummary | null> {
    const [evtRes, depRes, spentRes, swapRes, memRes] = await this.db.batch([
      this.db
        .prepare(
          `SELECT e.id, e.tag, e.target_budget_paise, e.ledger_version, p.display_name as custodian_name
           FROM events e
           LEFT JOIN event_participants p ON e.custodian_participant_id = p.id
           WHERE e.id = ?`
        )
        .bind(eventId),
      this.db
        .prepare(
          `SELECT
             COALESCE(SUM(amount_paise), 0) as total,
             COALESCE(SUM(CASE WHEN payment_method = 'UPI' THEN amount_paise ELSE 0 END), 0) as upi,
             COALESCE(SUM(CASE WHEN payment_method = 'CASH' THEN amount_paise ELSE 0 END), 0) as cash
           FROM pool_deposits WHERE event_id = ? AND is_active = 1`
        )
        .bind(eventId),
      this.db
        .prepare(
          `SELECT
             COALESCE(SUM(amount_paise), 0) as total_spent,
             COALESCE(SUM(CASE WHEN payment_source = 'KITTY' THEN amount_paise ELSE 0 END), 0) as kitty_spent,
             COALESCE(SUM(CASE WHEN payment_source = 'KITTY' AND payment_method = 'UPI' THEN amount_paise ELSE 0 END), 0) as kitty_upi,
             COALESCE(SUM(CASE WHEN payment_source = 'KITTY' AND payment_method = 'CASH' THEN amount_paise ELSE 0 END), 0) as kitty_cash
           FROM transactions
           WHERE event_id = ? AND is_active = 1 AND approval_status = 'APPROVED'`
        )
        .bind(eventId),
      this.db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN from_method = 'UPI' AND to_method = 'CASH' THEN amount_paise ELSE 0 END), 0) as upi_to_cash,
             COALESCE(SUM(CASE WHEN from_method = 'CASH' AND to_method = 'UPI' THEN amount_paise ELSE 0 END), 0) as cash_to_upi
           FROM kitty_swaps WHERE event_id = ? AND is_active = 1`
        )
        .bind(eventId),
      this.db
        .prepare("SELECT display_name FROM event_participants WHERE event_id = ? AND is_active = 1 ORDER BY id ASC")
        .bind(eventId),
    ]);

    const evt = evtRes.results[0] as any;
    if (!evt) return null;

    const dep = (depRes.results[0] as any) ?? { total: 0, upi: 0, cash: 0 };
    const sp = (spentRes.results[0] as any) ?? { total_spent: 0, kitty_spent: 0, kitty_upi: 0, kitty_cash: 0 };
    const sw = (swapRes.results[0] as any) ?? { upi_to_cash: 0, cash_to_upi: 0 };

    const upiLeft = dep.upi - sp.kitty_upi - sw.upi_to_cash + sw.cash_to_upi;
    const cashLeft = dep.cash - sp.kitty_cash - sw.cash_to_upi + sw.upi_to_cash;

    return {
      eventId: evt.id,
      tag: evt.tag,
      custodianName: evt.custodian_name || "Owner",
      memberNames: (memRes.results as { display_name: string }[]).map((r) => r.display_name),
      targetBudget: evt.target_budget_paise,
      totalDeposited: dep.total,
      depositedUpi: dep.upi,
      depositedCash: dep.cash,
      totalSpent: sp.total_spent,
      kittySpent: sp.kitty_spent,
      kittySpentUpi: sp.kitty_upi,
      kittySpentCash: sp.kitty_cash,
      upiLeft,
      cashLeft,
      remainingLiquidity: upiLeft + cashLeft,
      ledgerVersion: evt.ledger_version,
    };
  }

  async getEventLedgerVersion(eventId: number): Promise<number> {
    const row = await this.db
      .prepare("SELECT ledger_version FROM events WHERE id = ?")
      .bind(eventId)
      .first<{ ledger_version: number }>();
    return row?.ledger_version ?? 0;
  }

  async getFullGroupExpenseStats(eventId: number): Promise<{ count: number; totalPaise: number }> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) as c, COALESCE(SUM(amount_paise), 0) as s
         FROM transactions
         WHERE event_id = ? AND is_personal = 0 AND is_active = 1
           AND approval_status = 'APPROVED' AND split_mode = 'ALL'`
      )
      .bind(eventId)
      .first<{ c: number; s: number }>();
    return { count: row?.c ?? 0, totalPaise: row?.s ?? 0 };
  }

  async resplitFullGroupExpenses(eventId: number): Promise<{ updatedCount: number; totalPaise: number }> {
    const [txRes, partRes] = await this.db.batch([
      this.db
        .prepare(
          `SELECT id, amount_paise
           FROM transactions
           WHERE event_id = ? AND is_personal = 0 AND is_active = 1
             AND approval_status = 'APPROVED' AND split_mode = 'ALL'`
        )
        .bind(eventId),
      this.db
        .prepare("SELECT id FROM event_participants WHERE event_id = ? AND is_active = 1 ORDER BY id ASC")
        .bind(eventId),
    ]);

    const txs = txRes.results as { id: string; amount_paise: number }[];
    const activeIds = (partRes.results as { id: number }[]).map((p) => p.id);
    if (txs.length === 0 || activeIds.length === 0) {
      return { updatedCount: 0, totalPaise: 0 };
    }

    const stmts: D1PreparedStatement[] = [];
    let totalPaise = 0;

    for (const tx of txs) {
      totalPaise += tx.amount_paise;
      const newSplits = splitEvenlyPaise(tx.amount_paise, activeIds);
      stmts.push(this.db.prepare("DELETE FROM transaction_splits WHERE transaction_id = ?").bind(tx.id));
      for (const s of newSplits) {
        stmts.push(
          this.db
            .prepare("INSERT INTO transaction_splits (transaction_id, participant_id, amount_paise) VALUES (?, ?, ?)")
            .bind(tx.id, s.participantId, s.amountPaise)
        );
      }
    }

    stmts.push(
      this.db.prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?").bind(eventId)
    );

    // D1 batch handles hundreds of statements cleanly; chunk at 80 statements for safety on large events
    for (let i = 0; i < stmts.length; i += 80) {
      await this.db.batch(stmts.slice(i, i + 80));
    }

    return { updatedCount: txs.length, totalPaise };
  }

  async calculateEventNetBalances(eventId: number): Promise<{
    members: ParticipantNet[];
    totalSpendPaise: number;
    ledgerVersion: number;
  }> {
    const [evtRes, partRes, paidRes, depRes, splitRes, settledRes] = await this.db.batch([
      this.db.prepare("SELECT custodian_participant_id, ledger_version FROM events WHERE id = ?").bind(eventId),
      this.db.prepare("SELECT * FROM event_participants WHERE event_id = ? ORDER BY id ASC").bind(eventId),
      this.db
        .prepare(
          `SELECT paid_by_participant_id, payment_source, SUM(amount_paise) as total
           FROM transactions
           WHERE event_id = ? AND is_active = 1 AND approval_status = 'APPROVED'
           GROUP BY paid_by_participant_id, payment_source`
        )
        .bind(eventId),
      this.db
        .prepare(
          `SELECT participant_id, SUM(amount_paise) as total
           FROM pool_deposits WHERE event_id = ? AND is_active = 1
           GROUP BY participant_id`
        )
        .bind(eventId),
      this.db
        .prepare(
          `SELECT ts.participant_id, SUM(ts.amount_paise) as total
           FROM transaction_splits ts
           JOIN transactions t ON ts.transaction_id = t.id
           WHERE t.event_id = ? AND t.is_active = 1 AND t.approval_status = 'APPROVED'
           GROUP BY ts.participant_id`
        )
        .bind(eventId),
      this.db
        .prepare(
          `SELECT from_participant_id, to_participant_id, amount_paise
           FROM settlements WHERE event_id = ? AND status = 'SETTLED'`
        )
        .bind(eventId),
    ]);

    const evtRow = evtRes.results[0] as { custodian_participant_id: number | null; ledger_version: number } | undefined;
    const custodianId = evtRow?.custodian_participant_id ?? null;
    const ledgerVersion = evtRow?.ledger_version ?? 0;

    const nets = new Map<number, ParticipantNet>();
    for (const p of partRes.results as any[]) {
      nets.set(p.id, {
        participantId: p.id,
        userId: p.user_id,
        kind: p.kind,
        label: p.display_name,
        paidOutOfPocket: 0,
        kittyDeposited: 0,
        kittyHeldNet: 0,
        totalShare: 0,
        settledDelta: 0,
        balance: 0,
      });
    }

    let totalSpendPaise = 0;
    for (const r of paidRes.results as { paid_by_participant_id: number | null; payment_source: PaymentSource; total: number }[]) {
      totalSpendPaise += r.total;
      if (r.payment_source === "KITTY" && custodianId && nets.has(custodianId)) {
        const cust = nets.get(custodianId)!;
        cust.kittyHeldNet += r.total;
        cust.balance += r.total;
      } else if (r.paid_by_participant_id && nets.has(r.paid_by_participant_id)) {
        const entry = nets.get(r.paid_by_participant_id)!;
        entry.paidOutOfPocket += r.total;
        entry.balance += r.total;
      }
    }

    for (const d of depRes.results as { participant_id: number; total: number }[]) {
      if (nets.has(d.participant_id) && custodianId && nets.has(custodianId)) {
        const depositor = nets.get(d.participant_id)!;
        depositor.kittyDeposited += d.total;
        depositor.balance += d.total;
        const cust = nets.get(custodianId)!;
        cust.kittyHeldNet -= d.total;
        cust.balance -= d.total;
      }
    }

    for (const s of splitRes.results as { participant_id: number; total: number }[]) {
      if (nets.has(s.participant_id)) {
        const entry = nets.get(s.participant_id)!;
        entry.totalShare += s.total;
        entry.balance -= s.total;
      }
    }

    for (const st of settledRes.results as { from_participant_id: number; to_participant_id: number; amount_paise: number }[]) {
      if (nets.has(st.from_participant_id)) {
        const from = nets.get(st.from_participant_id)!;
        from.settledDelta += st.amount_paise;
        from.balance += st.amount_paise;
      }
      if (nets.has(st.to_participant_id)) {
        const to = nets.get(st.to_participant_id)!;
        to.settledDelta -= st.amount_paise;
        to.balance -= st.amount_paise;
      }
    }

    return { members: [...nets.values()], totalSpendPaise, ledgerVersion };
  }

  async getEventCategoryBreakdown(eventId: number): Promise<{ category: string; total_paise: number }[]> {
    const { results } = await this.db
      .prepare(
        `SELECT category, SUM(amount_paise) as total_paise
         FROM transactions
         WHERE event_id = ? AND is_active = 1 AND approval_status = 'APPROVED'
         GROUP BY category
         ORDER BY total_paise DESC`
      )
      .bind(eventId)
      .all<{ category: string; total_paise: number }>();
    return results;
  }

  // ==========================================
  // Personal Summaries, Monthly Stats & CSV Exports
  // ==========================================
  async getPersonalPeriodEntries(startDate: string, endDate: string): Promise<{
    totalPaise: number;
    entries: { expense_date: string; category: string; description: string; amount_paise: number; payment_method: string; already_paid?: number }[];
  }> {
    await this.ensureSchema();
    const [entriesRes, sumRes] = await this.db.batch([
      this.db
        .prepare(
          `SELECT t.expense_date, t.category, t.description, t.amount_paise, t.payment_method, COALESCE(t.already_paid, 0) as already_paid
           FROM transactions t
           LEFT JOIN personal_trackers pt ON t.tracker_id = pt.id
           WHERE t.is_personal = 1 AND t.is_active = 1 AND t.approval_status = 'APPROVED'
             AND (t.tracker_id IS NULL OR COALESCE(pt.include_in_monthly, 1) = 1)
             AND t.expense_date >= ? AND t.expense_date <= ?
           ORDER BY t.expense_date DESC, t.created_at DESC
           LIMIT 50`
        )
        .bind(startDate, endDate),
      this.db
        .prepare(
          `SELECT COALESCE(SUM(t.amount_paise), 0) AS total_paise
           FROM transactions t
           LEFT JOIN personal_trackers pt ON t.tracker_id = pt.id
           WHERE t.is_personal = 1 AND t.is_active = 1 AND t.approval_status = 'APPROVED'
             AND (t.tracker_id IS NULL OR COALESCE(pt.include_in_monthly, 1) = 1)
             AND t.expense_date >= ? AND t.expense_date <= ?`
        )
        .bind(startDate, endDate),
    ]);

    const entries = entriesRes.results as {
      expense_date: string;
      category: string;
      description: string;
      amount_paise: number;
      payment_method: string;
      already_paid: number;
    }[];
    const sumRow = (sumRes.results[0] as { total_paise?: number } | undefined) ?? undefined;
    const totalPaise = Number(sumRow?.total_paise ?? 0);
    return { totalPaise, entries };
  }

  async getOwnerMonthlyCategorySpend(ownerUserId: number, yearMonth: string, category: string): Promise<number> {
    await this.ensureSchema();
    const startDate = `${yearMonth}-01`;
    const endDate = `${yearMonth}-31`;
    const [pRes, eRes] = await this.db.batch([
      this.db
        .prepare(
          `SELECT COALESCE(SUM(t.amount_paise), 0) as total
           FROM transactions t
           LEFT JOIN personal_trackers pt ON t.tracker_id = pt.id
           WHERE t.is_personal = 1 AND t.is_active = 1 AND t.approval_status = 'APPROVED'
             AND (t.tracker_id IS NULL OR COALESCE(pt.include_in_monthly, 1) = 1)
             AND t.category = ? AND t.expense_date >= ? AND t.expense_date <= ?`
        )
        .bind(category, startDate, endDate),
      this.db
        .prepare(
          `SELECT COALESCE(SUM(ts.amount_paise), 0) as total
           FROM transaction_splits ts
           JOIN transactions t ON ts.transaction_id = t.id
           JOIN event_participants ep ON ts.participant_id = ep.id
           WHERE t.is_personal = 0 AND t.is_active = 1 AND t.approval_status = 'APPROVED'
             AND ep.user_id = ? AND t.category = ? AND t.expense_date >= ? AND t.expense_date <= ?`
        )
        .bind(ownerUserId, category, startDate, endDate),
    ]);
    const p = (pRes.results[0] as { total: number } | undefined)?.total ?? 0;
    const e = (eRes.results[0] as { total: number } | undefined)?.total ?? 0;
    return p + e;
  }

  async getOwnerMonthOverview(ownerUserId: number, yearMonth: string): Promise<{
    personalPaise: number;
    personalCount: number;
    alreadyPaidPaise: number;
    alreadyPaidCount: number;
    tripSharePaise: number;
    tripCount: number;
    activeTripsCount: number;
    categories: { category: string; total_paise: number; tx_count: number }[];
  }> {
    await this.ensureSchema();
    const startDate = `${yearMonth}-01`;
    const endDate = `${yearMonth}-31`;

    const [pRes, eRes, catRes, activeRes] = await this.db.batch([
      this.db
        .prepare(
          `SELECT COUNT(*) as c,
                  COALESCE(SUM(t.amount_paise), 0) as s,
                  COALESCE(SUM(CASE WHEN COALESCE(t.already_paid, 0) = 1 THEN t.amount_paise ELSE 0 END), 0) as ap_s,
                  COUNT(CASE WHEN COALESCE(t.already_paid, 0) = 1 THEN 1 END) as ap_c
           FROM transactions t
           LEFT JOIN personal_trackers pt ON t.tracker_id = pt.id
           WHERE t.is_personal = 1 AND t.is_active = 1 AND t.approval_status = 'APPROVED'
             AND (t.tracker_id IS NULL OR COALESCE(pt.include_in_monthly, 1) = 1)
             AND t.expense_date >= ? AND t.expense_date <= ?`
        )
        .bind(startDate, endDate),
      this.db
        .prepare(
          `SELECT COUNT(*) as c, COALESCE(SUM(ts.amount_paise), 0) as s
           FROM transaction_splits ts
           JOIN transactions t ON ts.transaction_id = t.id
           JOIN event_participants ep ON ts.participant_id = ep.id
           WHERE t.is_personal = 0 AND t.is_active = 1 AND t.approval_status = 'APPROVED'
             AND ep.user_id = ? AND t.expense_date >= ? AND t.expense_date <= ?`
        )
        .bind(ownerUserId, startDate, endDate),
      this.db
        .prepare(
          `SELECT category, SUM(share_paise) as total_paise, COUNT(*) as tx_count
           FROM (
             SELECT t.category, t.amount_paise as share_paise
             FROM transactions t
             LEFT JOIN personal_trackers pt ON t.tracker_id = pt.id
             WHERE t.is_personal = 1 AND t.is_active = 1 AND t.approval_status = 'APPROVED'
               AND (t.tracker_id IS NULL OR COALESCE(pt.include_in_monthly, 1) = 1)
               AND t.expense_date >= ? AND t.expense_date <= ?
             UNION ALL
             SELECT t.category, ts.amount_paise as share_paise
             FROM transaction_splits ts
             JOIN transactions t ON ts.transaction_id = t.id
             JOIN event_participants ep ON ts.participant_id = ep.id
             WHERE t.is_personal = 0 AND t.is_active = 1 AND t.approval_status = 'APPROVED'
               AND ep.user_id = ? AND t.expense_date >= ? AND t.expense_date <= ?
           )
           GROUP BY category
           ORDER BY total_paise DESC`
        )
        .bind(startDate, endDate, ownerUserId, startDate, endDate),
      this.db.prepare("SELECT COUNT(*) as c FROM events WHERE status = 'ACTIVE'"),
    ]);

    const p = (pRes.results[0] as { c: number; s: number; ap_s?: number; ap_c?: number } | undefined) ?? {
      c: 0,
      s: 0,
      ap_s: 0,
      ap_c: 0,
    };
    const e = (eRes.results[0] as { c: number; s: number } | undefined) ?? { c: 0, s: 0 };
    const a = (activeRes.results[0] as { c: number } | undefined) ?? { c: 0 };

    return {
      personalPaise: p.s,
      personalCount: p.c,
      alreadyPaidPaise: Number(p.ap_s ?? 0),
      alreadyPaidCount: Number(p.ap_c ?? 0),
      tripSharePaise: e.s,
      tripCount: e.c,
      activeTripsCount: a.c,
      categories: (catRes.results as { category: string; total_paise: number; tx_count: number }[]) || [],
    };
  }

  async exportPersonalMonthRows(ownerUserId: number, yearMonth: string): Promise<CsvTxRow[]> {
    await this.ensureSchema();
    const startDate = `${yearMonth}-01`;
    const endDate = `${yearMonth}-31`;
    const { results } = await this.db
      .prepare(
        `SELECT id, expense_date, scope, category, description, paid_by, source, method, amount_paise, owner_share_paise
         FROM (
           SELECT t.id, t.expense_date, COALESCE(pt.tag, 'Personal') as scope, t.category, t.description,
                  'Owner' as paid_by, t.payment_source as source, t.payment_method as method,
                  t.amount_paise, t.amount_paise as owner_share_paise
           FROM transactions t
           LEFT JOIN personal_trackers pt ON t.tracker_id = pt.id
           WHERE t.is_personal = 1 AND t.is_active = 1 AND t.approval_status = 'APPROVED'
             AND t.expense_date >= ? AND t.expense_date <= ?
           UNION ALL
           SELECT t.id, t.expense_date, e.tag as scope, t.category, t.description,
                  COALESCE(payer.display_name, 'Event Pool') as paid_by, t.payment_source as source,
                  t.payment_method as method, t.amount_paise, ts.amount_paise as owner_share_paise
           FROM transaction_splits ts
           JOIN transactions t ON ts.transaction_id = t.id
           JOIN events e ON t.event_id = e.id
           JOIN event_participants ep ON ts.participant_id = ep.id
           LEFT JOIN event_participants payer ON t.paid_by_participant_id = payer.id
           WHERE t.is_personal = 0 AND t.is_active = 1 AND t.approval_status = 'APPROVED'
             AND ep.user_id = ? AND t.expense_date >= ? AND t.expense_date <= ?
         )
         ORDER BY expense_date ASC, id ASC`
      )
      .bind(startDate, endDate, ownerUserId, startDate, endDate)
      .all<CsvTxRow>();
    return results;
  }

  async exportTripRows(eventId: number): Promise<CsvTxRow[]> {
    const { results } = await this.db
      .prepare(
        `SELECT t.id, t.expense_date, e.tag as scope, t.category, t.description,
                COALESCE(ep.display_name, 'Event Pool') as paid_by,
                t.payment_source as source, t.payment_method as method, t.amount_paise
         FROM transactions t
         JOIN events e ON t.event_id = e.id
         LEFT JOIN event_participants ep ON t.paid_by_participant_id = ep.id
         WHERE t.event_id = ? AND t.is_active = 1 AND t.approval_status = 'APPROVED'
         ORDER BY t.expense_date ASC, t.created_at ASC`
      )
      .bind(eventId)
      .all<CsvTxRow>();
    return results;
  }
}
