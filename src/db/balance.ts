// Personal Balance Credits / Top-ups Repository (Integer Paise Only)
// Includes an idempotent once-per-isolate schema guard so Workers deployed with
// plain `npx wrangler deploy` work immediately without manual migration steps.

import { BalanceCreditRecord, MonthlyBudgetRecord, PaymentMethod } from "../types/domain";
import { BudgetsRepo } from "./budgets";
import { generateShortId } from "./client";

const ensuredDbs = new WeakSet<D1Database>();

export class BalanceRepo {
  private budgets: BudgetsRepo;

  constructor(private db: D1Database) {
    this.budgets = new BudgetsRepo(db);
  }

  async ensureSchema(): Promise<void> {
    if (ensuredDbs.has(this.db)) return;
    await this.db.batch([
      this.db.prepare(
        `CREATE TABLE IF NOT EXISTS balance_credits (
          id TEXT PRIMARY KEY,
          year_month TEXT NOT NULL,
          amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
          payment_method TEXT NOT NULL DEFAULT 'UPI' CHECK (payment_method IN ('UPI', 'CASH', 'CARD')),
          note TEXT NOT NULL,
          credit_date TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          source_chat_id TEXT,
          source_message_id INTEGER,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
      ),
      this.db.prepare(
        `CREATE INDEX IF NOT EXISTS idx_balance_credits_ym ON balance_credits(year_month, is_active)`
      ),
    ]);
    ensuredDbs.add(this.db);
  }

  async create(params: {
    yearMonth: string;
    amountPaise: number;
    paymentMethod: PaymentMethod;
    note: string;
    creditDate: string;
  }): Promise<{ credit: BalanceCreditRecord; monthly: MonthlyBudgetRecord }> {
    await this.ensureSchema();
    const id = generateShortId("BAL");
    const note = params.note.trim() || "Balance Top-up";
    const curr = await this.budgets.getMonthlyBudget(params.yearMonth);
    const initialPocket = Math.max(0, curr.pocket_paise + params.amountPaise);

    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO balance_credits (id, year_month, amount_paise, payment_method, note, credit_date, is_active)
           VALUES (?, ?, ?, ?, ?, ?, 1)`
        )
        .bind(id, params.yearMonth, params.amountPaise, params.paymentMethod, note, params.creditDate),
      this.db
        .prepare(
          `INSERT INTO monthly_budgets (year_month, pocket_paise, spend_cap_paise, updated_at)
           VALUES (?, ?, ?, CURRENT_TIMESTAMP)
           ON CONFLICT(year_month) DO UPDATE SET
             pocket_paise = MAX(0, monthly_budgets.pocket_paise + ?),
             updated_at = CURRENT_TIMESTAMP`
        )
        .bind(params.yearMonth, initialPocket, curr.spend_cap_paise, params.amountPaise),
    ]);

    const monthly = await this.budgets.getMonthlyBudget(params.yearMonth);

    const credit: BalanceCreditRecord = {
      id,
      year_month: params.yearMonth,
      amount_paise: params.amountPaise,
      payment_method: params.paymentMethod,
      note,
      credit_date: params.creditDate,
      is_active: 1,
      source_chat_id: null,
      source_message_id: null,
      created_at: new Date().toISOString(),
    };

    return { credit, monthly };
  }

  async setMessages(id: string, chatId: string, messageId: number): Promise<void> {
    await this.ensureSchema();
    await this.db
      .prepare("UPDATE balance_credits SET source_chat_id = ?, source_message_id = ? WHERE id = ?")
      .bind(chatId, messageId, id.toUpperCase())
      .run();
  }

  async getById(id: string): Promise<BalanceCreditRecord | null> {
    await this.ensureSchema();
    return this.db
      .prepare(
        `SELECT id, year_month, amount_paise, payment_method, note, credit_date, is_active,
                source_chat_id, source_message_id, created_at
         FROM balance_credits WHERE id = ?`
      )
      .bind(id.toUpperCase())
      .first<BalanceCreditRecord>();
  }

  async cyclePaymentMethod(id: string): Promise<BalanceCreditRecord | null> {
    await this.ensureSchema();
    const current = await this.getById(id);
    if (!current || current.is_active !== 1) return null;

    const next: PaymentMethod =
      current.payment_method === "UPI" ? "CASH" : current.payment_method === "CASH" ? "CARD" : "UPI";

    await this.db
      .prepare("UPDATE balance_credits SET payment_method = ? WHERE id = ? AND is_active = 1")
      .bind(next, current.id)
      .run();

    return { ...current, payment_method: next };
  }

  async voidCredit(id: string): Promise<{ credit: BalanceCreditRecord; monthly: MonthlyBudgetRecord } | null> {
    await this.ensureSchema();
    const current = await this.getById(id);
    if (!current || current.is_active !== 1) return null;

    const curr = await this.budgets.getMonthlyBudget(current.year_month);
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO monthly_budgets (year_month, pocket_paise, spend_cap_paise, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)`
      )
      .bind(current.year_month, curr.pocket_paise, curr.spend_cap_paise)
      .run();

    const [updRes] = await this.db.batch([
      this.db
        .prepare("UPDATE balance_credits SET is_active = 0 WHERE id = ? AND is_active = 1")
        .bind(current.id),
      this.db
        .prepare(
          `UPDATE monthly_budgets
           SET pocket_paise = MAX(0, pocket_paise - ?),
               updated_at = CURRENT_TIMESTAMP
           WHERE year_month = ? AND changes() > 0`
        )
        .bind(current.amount_paise, current.year_month),
    ]);
    if ((updRes.meta.changes ?? 0) === 0) return null;

    const monthly = await this.budgets.getMonthlyBudget(current.year_month);
    return { credit: { ...current, is_active: 0 }, monthly };
  }

  async restoreCredit(id: string): Promise<{ credit: BalanceCreditRecord; monthly: MonthlyBudgetRecord } | null> {
    await this.ensureSchema();
    const current = await this.getById(id);
    if (!current || current.is_active !== 0) return null;

    const curr = await this.budgets.getMonthlyBudget(current.year_month);
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO monthly_budgets (year_month, pocket_paise, spend_cap_paise, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)`
      )
      .bind(current.year_month, curr.pocket_paise, curr.spend_cap_paise)
      .run();

    const [updRes] = await this.db.batch([
      this.db
        .prepare("UPDATE balance_credits SET is_active = 1 WHERE id = ? AND is_active = 0")
        .bind(current.id),
      this.db
        .prepare(
          `UPDATE monthly_budgets
           SET pocket_paise = MAX(0, pocket_paise + ?),
               updated_at = CURRENT_TIMESTAMP
           WHERE year_month = ? AND changes() > 0`
        )
        .bind(current.amount_paise, current.year_month),
    ]);
    if ((updRes.meta.changes ?? 0) === 0) return null;

    const monthly = await this.budgets.getMonthlyBudget(current.year_month);
    return { credit: { ...current, is_active: 1 }, monthly };
  }

  async getMonthTopupSummary(yearMonth: string): Promise<{ totalPaise: number; count: number }> {
    await this.ensureSchema();
    const row = await this.db
      .prepare(
        `SELECT COALESCE(SUM(amount_paise), 0) as total_paise, COUNT(*) as cnt
         FROM balance_credits
         WHERE year_month = ? AND is_active = 1`
      )
      .bind(yearMonth)
      .first<{ total_paise: number; cnt: number }>();

    return {
      totalPaise: Number(row?.total_paise ?? 0),
      count: Number(row?.cnt ?? 0),
    };
  }
}
