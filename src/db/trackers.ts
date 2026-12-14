// Long-History Personal Trackers Repository (e.g. #Doctor, #Advocate, #CarMaintenance)
// Strictly personal, cumulative all-time history across months/years without group split/pool clutter.
// Includes an idempotent once-per-isolate schema guard for zero-downtime upgrades.

import {
  PersonalTrackerRecord,
  TrackerEntryRecord,
  TrackerHistoryPage,
  TrackerOverviewItem,
  TrackerSummary,
} from "../types/domain";
import { ensureColumns } from "./schema";

const ensuredTrackerDbs = new WeakSet<D1Database>();

export function normalizeTrackerTag(raw: string): { tag: string; name: string } {
  const cleaned = raw.trim().replace(/^#+/, "").replace(/\s+/g, " ");
  const safeName = cleaned || "Tracker";
  const slug = safeName
    .split(/\s+/)
    .map((part) => part.replace(/[^a-zA-Z0-9_-]+/g, ""))
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
  const tag = `#${slug || "Tracker"}`;
  return { tag, name: safeName };
}

export class TrackersRepo {
  constructor(private db: D1Database) {}

  async ensureSchema(force = false): Promise<void> {
    if (!force && ensuredTrackerDbs.has(this.db)) return;
    await this.db.batch([
      this.db.prepare(
        `CREATE TABLE IF NOT EXISTS personal_trackers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tag TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          thread_id INTEGER UNIQUE,
          target_budget_paise INTEGER NOT NULL DEFAULT 0,
          include_in_monthly INTEGER NOT NULL DEFAULT 1,
          dashboard_message_id INTEGER,
          status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
      ),
      this.db.prepare(
        `CREATE INDEX IF NOT EXISTS idx_trackers_status ON personal_trackers(status, updated_at DESC)`
      ),
    ]);

    await ensureColumns(this.db, "transactions", [
      { name: "tracker_id", definition: "INTEGER" },
    ]);
    await this.db
      .prepare(
        "CREATE INDEX IF NOT EXISTS idx_tx_tracker ON transactions(tracker_id, is_active, expense_date DESC)"
      )
      .run()
      .catch(() => {});

    ensuredTrackerDbs.add(this.db);
  }

  async create(params: {
    name: string;
    tag?: string;
    threadId?: number | null;
    targetBudgetPaise?: number;
    includeInMonthly?: boolean;
  }): Promise<PersonalTrackerRecord> {
    await this.ensureSchema();
    const norm = normalizeTrackerTag(params.tag || params.name);
    const displayName = params.name.trim().replace(/^#+/, "") || norm.name;
    const budget = Math.max(0, Math.trunc(params.targetBudgetPaise ?? 0));
    const includeMonthly = params.includeInMonthly === false ? 0 : 1;

    // Check existing by tag (reactivate if previously archived)
    const existing = await this.getByTag(norm.tag, true);
    if (existing) {
      await this.db
        .prepare(
          `UPDATE personal_trackers
           SET name = ?,
               thread_id = COALESCE(?, thread_id),
               target_budget_paise = CASE WHEN ? > 0 THEN ? ELSE target_budget_paise END,
               status = 'ACTIVE',
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        )
        .bind(displayName, params.threadId ?? null, budget, budget, existing.id)
        .run();
      return (await this.getById(existing.id, true))!;
    }

    const row = await this.db
      .prepare(
        `INSERT INTO personal_trackers (
           tag, name, thread_id, target_budget_paise, include_in_monthly, status
         ) VALUES (?, ?, ?, ?, ?, 'ACTIVE')
         RETURNING *`
      )
      .bind(norm.tag, displayName, params.threadId ?? null, budget, includeMonthly)
      .first<PersonalTrackerRecord>();

    if (!row) throw new Error("Failed to create personal tracker");
    return row;
  }

  async getById(id: number, includeArchived = false): Promise<PersonalTrackerRecord | null> {
    await this.ensureSchema();
    const sql = includeArchived
      ? "SELECT * FROM personal_trackers WHERE id = ?"
      : "SELECT * FROM personal_trackers WHERE id = ? AND status = 'ACTIVE'";
    return this.db.prepare(sql).bind(id).first<PersonalTrackerRecord>();
  }

  async getByTag(raw: string, includeArchived = false): Promise<PersonalTrackerRecord | null> {
    await this.ensureSchema();
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const withHash = trimmed.startsWith("#") ? trimmed.toLowerCase() : `#${trimmed.toLowerCase()}`;
    const plain = trimmed.replace(/^#+/, "").toLowerCase();
    const statusClause = includeArchived ? "" : "AND status = 'ACTIVE'";
    return this.db
      .prepare(
        `SELECT * FROM personal_trackers
         WHERE (LOWER(tag) = ? OR LOWER(name) = ?) ${statusClause}
         LIMIT 1`
      )
      .bind(withHash, plain)
      .first<PersonalTrackerRecord>();
  }

  async getByThreadId(threadId: number, includeArchived = false): Promise<PersonalTrackerRecord | null> {
    try {
      await this.ensureSchema();
      const sql = includeArchived
        ? "SELECT * FROM personal_trackers WHERE thread_id = ?"
        : "SELECT * FROM personal_trackers WHERE thread_id = ? AND status = 'ACTIVE'";
      return await this.db.prepare(sql).bind(threadId).first<PersonalTrackerRecord>();
    } catch {
      return null;
    }
  }

  async listActive(): Promise<TrackerOverviewItem[]> {
    return this.listByStatus("ACTIVE");
  }

  async listArchived(): Promise<TrackerOverviewItem[]> {
    return this.listByStatus("ARCHIVED");
  }

  async countArchived(): Promise<number> {
    await this.ensureSchema();
    const row = await this.db
      .prepare("SELECT COUNT(*) AS cnt FROM personal_trackers WHERE status = 'ARCHIVED'")
      .first<{ cnt: number }>();
    return Number(row?.cnt ?? 0);
  }

  private async listByStatus(status: "ACTIVE" | "ARCHIVED"): Promise<TrackerOverviewItem[]> {
    await this.ensureSchema();
    const { results } = await this.db
      .prepare(
        `SELECT pt.*,
                COALESCE(SUM(CASE WHEN t.is_active = 1 THEN t.amount_paise ELSE 0 END), 0) AS total_paise,
                COUNT(CASE WHEN t.is_active = 1 THEN 1 END) AS entry_count,
                MAX(CASE WHEN t.is_active = 1 THEN t.expense_date END) AS last_entry_date
         FROM personal_trackers pt
         LEFT JOIN transactions t ON t.tracker_id = pt.id
         WHERE pt.status = ?
         GROUP BY pt.id
         ORDER BY COALESCE(MAX(t.created_at), pt.updated_at) DESC, pt.id DESC`
      )
      .bind(status)
      .all<TrackerOverviewItem>();
    return results.map((r) => ({
      ...r,
      total_paise: Number(r.total_paise ?? 0),
      entry_count: Number(r.entry_count ?? 0),
    }));
  }

  async listHistoryPage(
    trackerId: number,
    page: number,
    pageSize = 8
  ): Promise<TrackerHistoryPage | null> {
    await this.ensureSchema();
    const tracker = await this.getById(trackerId, true);
    if (!tracker) return null;

    const agg = await this.db
      .prepare(
        `SELECT COALESCE(SUM(amount_paise), 0) AS total_paise,
                COUNT(*) AS entry_count
         FROM transactions
         WHERE tracker_id = ? AND is_active = 1`
      )
      .bind(trackerId)
      .first<{ total_paise: number; entry_count: number }>();

    const totalCount = Number(agg?.entry_count ?? 0);
    const totalPaise = Number(agg?.total_paise ?? 0);
    const safePageSize = Math.max(1, Math.min(20, pageSize));
    const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));
    const safePage = Math.min(Math.max(1, Math.trunc(page || 1)), totalPages);
    const offset = (safePage - 1) * safePageSize;

    const { results } = await this.db
      .prepare(
        `SELECT id, expense_date, category, description, amount_paise, payment_method,
                CASE WHEN receipt_file_id IS NOT NULL THEN 1 ELSE 0 END AS has_receipt
         FROM transactions
         WHERE tracker_id = ? AND is_active = 1
         ORDER BY expense_date DESC, created_at DESC
         LIMIT ? OFFSET ?`
      )
      .bind(trackerId, safePageSize, offset)
      .all<{
        id: string;
        expense_date: string;
        category: string;
        description: string;
        amount_paise: number;
        payment_method: string;
        has_receipt: number;
      }>();

    const entries: TrackerEntryRecord[] = results.map((e) => ({
      id: e.id,
      expense_date: e.expense_date,
      category: e.category,
      description: e.description,
      amount_paise: Number(e.amount_paise),
      payment_method: e.payment_method,
      has_receipt: e.has_receipt === 1,
    }));

    return {
      tracker,
      entries,
      totalCount,
      totalPaise,
      page: safePage,
      totalPages,
    };
  }

  async getSummary(trackerId: number, yearMonth: string, limit = 12): Promise<TrackerSummary | null> {
    await this.ensureSchema();
    const tracker = await this.getById(trackerId, true);
    if (!tracker) return null;

    const [aggR, monthR, entriesR] = await this.db.batch([
      this.db
        .prepare(
          `SELECT COALESCE(SUM(amount_paise), 0) AS total_paise,
                  COUNT(*) AS entry_count,
                  MIN(expense_date) AS first_date,
                  MAX(expense_date) AS last_date
           FROM transactions
           WHERE tracker_id = ? AND is_active = 1`
        )
        .bind(trackerId),
      this.db
        .prepare(
          `SELECT COALESCE(SUM(amount_paise), 0) AS month_paise
           FROM transactions
           WHERE tracker_id = ? AND is_active = 1 AND SUBSTR(expense_date, 1, 7) = ?`
        )
        .bind(trackerId, yearMonth),
      this.db
        .prepare(
          `SELECT id, expense_date, category, description, amount_paise, payment_method,
                  CASE WHEN receipt_file_id IS NOT NULL THEN 1 ELSE 0 END AS has_receipt
           FROM transactions
           WHERE tracker_id = ? AND is_active = 1
           ORDER BY expense_date DESC, created_at DESC
           LIMIT ?`
        )
        .bind(trackerId, limit),
    ]);

    const agg = (aggR.results[0] as {
      total_paise: number;
      entry_count: number;
      first_date: string | null;
      last_date: string | null;
    } | undefined) ?? { total_paise: 0, entry_count: 0, first_date: null, last_date: null };

    const month = (monthR.results[0] as { month_paise: number } | undefined) ?? { month_paise: 0 };

    const entries = (entriesR.results as {
      id: string;
      expense_date: string;
      category: string;
      description: string;
      amount_paise: number;
      payment_method: string;
      has_receipt: number;
    }[]).map<TrackerEntryRecord>((e) => ({
      id: e.id,
      expense_date: e.expense_date,
      category: e.category,
      description: e.description,
      amount_paise: Number(e.amount_paise),
      payment_method: e.payment_method,
      has_receipt: e.has_receipt === 1,
    }));

    return {
      tracker,
      totalPaise: Number(agg.total_paise ?? 0),
      thisMonthPaise: Number(month.month_paise ?? 0),
      entryCount: Number(agg.entry_count ?? 0),
      firstDate: agg.first_date,
      lastDate: agg.last_date,
      recentEntries: entries,
    };
  }

  async exportRows(trackerId: number): Promise<
    {
      id: string;
      expense_date: string;
      category: string;
      description: string;
      payment_method: string;
      amount_paise: number;
      has_receipt: boolean;
    }[]
  > {
    await this.ensureSchema();
    const { results } = await this.db
      .prepare(
        `SELECT id, expense_date, category, description, payment_method, amount_paise,
                CASE WHEN receipt_file_id IS NOT NULL THEN 1 ELSE 0 END AS has_receipt
         FROM transactions
         WHERE tracker_id = ? AND is_active = 1
         ORDER BY expense_date ASC, created_at ASC`
      )
      .bind(trackerId)
      .all<{
        id: string;
        expense_date: string;
        category: string;
        description: string;
        payment_method: string;
        amount_paise: number;
        has_receipt: number;
      }>();

    return results.map((r) => ({
      id: r.id,
      expense_date: r.expense_date,
      category: r.category,
      description: r.description,
      payment_method: r.payment_method,
      amount_paise: Number(r.amount_paise),
      has_receipt: r.has_receipt === 1,
    }));
  }

  async setBudget(trackerId: number, budgetPaise: number): Promise<PersonalTrackerRecord | null> {
    await this.ensureSchema();
    const safeBudget = Math.max(0, Math.trunc(budgetPaise));
    await this.db
      .prepare(
        "UPDATE personal_trackers SET target_budget_paise = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      )
      .bind(safeBudget, trackerId)
      .run();
    return this.getById(trackerId, true);
  }

  async toggleIncludeInMonthly(trackerId: number): Promise<PersonalTrackerRecord | null> {
    await this.ensureSchema();
    await this.db
      .prepare(
        `UPDATE personal_trackers
         SET include_in_monthly = CASE WHEN include_in_monthly = 1 THEN 0 ELSE 1 END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      )
      .bind(trackerId)
      .run();
    return this.getById(trackerId, true);
  }

  async setDashboardMessageId(trackerId: number, messageId: number): Promise<void> {
    await this.ensureSchema();
    await this.db
      .prepare(
        "UPDATE personal_trackers SET dashboard_message_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      )
      .bind(messageId, trackerId)
      .run();
  }

  async setThreadId(trackerId: number, threadId: number): Promise<void> {
    await this.ensureSchema();
    await this.db
      .prepare(
        "UPDATE personal_trackers SET thread_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      )
      .bind(threadId, trackerId)
      .run();
  }

  async renameByThreadId(threadId: number, rawName: string): Promise<PersonalTrackerRecord | null> {
    await this.ensureSchema();
    const existing = await this.getByThreadId(threadId);
    if (!existing) return null;
    const norm = normalizeTrackerTag(rawName);
    const displayName = rawName.trim().replace(/^#+/, "") || norm.name;
    await this.db
      .prepare(
        "UPDATE personal_trackers SET tag = ?, name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      )
      .bind(norm.tag, displayName, existing.id)
      .run();
    return this.getById(existing.id, true);
  }

  async setStatus(trackerId: number, status: "ACTIVE" | "ARCHIVED"): Promise<void> {
    await this.ensureSchema();
    await this.db
      .prepare("UPDATE personal_trackers SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(status, trackerId)
      .run();
  }

  // Soft Detach: converts all active entries back to standard Personal (tracker_id = NULL),
  // clears solo topic link, and archives the ledger. Returns detached tx IDs for Audit Log Undo.
  async softDetach(trackerId: number): Promise<{
    tracker: PersonalTrackerRecord;
    detachedTxIds: string[];
    detachedCount: number;
    detachedTotalPaise: number;
    previousThreadId: number | null;
  } | null> {
    await this.ensureSchema();
    const tracker = await this.getById(trackerId, true);
    if (!tracker) return null;

    const { results } = await this.db
      .prepare(
        `SELECT id, amount_paise FROM transactions
         WHERE tracker_id = ? AND is_active = 1`
      )
      .bind(trackerId)
      .all<{ id: string; amount_paise: number }>();

    const detachedTxIds = results.map((r) => r.id);
    const detachedTotalPaise = results.reduce((sum, r) => sum + Number(r.amount_paise ?? 0), 0);

    await this.db.batch([
      this.db
        .prepare("UPDATE transactions SET tracker_id = NULL WHERE tracker_id = ? AND is_active = 1")
        .bind(trackerId),
      this.db
        .prepare(
          `UPDATE personal_trackers
           SET thread_id = NULL, status = 'ARCHIVED', updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        )
        .bind(trackerId),
    ]);

    return {
      tracker,
      detachedTxIds,
      detachedCount: detachedTxIds.length,
      detachedTotalPaise,
      previousThreadId: tracker.thread_id,
    };
  }

  async reattachTransactions(
    trackerId: number,
    txIds: string[],
    previousThreadId?: number | null
  ): Promise<boolean> {
    await this.ensureSchema();
    const tracker = await this.getById(trackerId, true);
    if (!tracker) return false;

    const stmts: D1PreparedStatement[] = [
      this.db
        .prepare(
          `UPDATE personal_trackers
           SET status = 'ACTIVE',
               thread_id = COALESCE(thread_id, ?),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        )
        .bind(previousThreadId ?? null, trackerId),
    ];

    for (const txId of txIds) {
      stmts.push(
        this.db
          .prepare("UPDATE transactions SET tracker_id = ? WHERE id = ? AND is_personal = 1")
          .bind(trackerId, txId)
      );
    }

    for (let i = 0; i < stmts.length; i += 80) {
      await this.db.batch(stmts.slice(i, i + 80));
    }
    return true;
  }

  // Permanent Delete: either keeps entries as standard Personal or soft-archives all entries,
  // then permanently removes the ledger record from personal_trackers.
  async deleteLedger(
    trackerId: number,
    mode: "KEEP_ENTRIES" | "DELETE_ENTRIES"
  ): Promise<{
    tracker: PersonalTrackerRecord;
    affectedCount: number;
    affectedTotalPaise: number;
  } | null> {
    await this.ensureSchema();
    const tracker = await this.getById(trackerId, true);
    if (!tracker) return null;

    const agg = await this.db
      .prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_paise), 0) AS total
         FROM transactions
         WHERE tracker_id = ? AND is_active = 1`
      )
      .bind(trackerId)
      .first<{ cnt: number; total: number }>();

    const txStmt =
      mode === "DELETE_ENTRIES"
        ? this.db
            .prepare("UPDATE transactions SET tracker_id = NULL, is_active = 0 WHERE tracker_id = ?")
            .bind(trackerId)
        : this.db
            .prepare("UPDATE transactions SET tracker_id = NULL WHERE tracker_id = ?")
            .bind(trackerId);

    await this.db.batch([
      txStmt,
      this.db.prepare("DELETE FROM personal_trackers WHERE id = ?").bind(trackerId),
    ]);

    return {
      tracker,
      affectedCount: Number(agg?.cnt ?? 0),
      affectedTotalPaise: Number(agg?.total ?? 0),
    };
  }
}
