// Running Casebook & Long-History Personal Ledgers Repository (e.g. "Ajay Advocate", "Doctor")
// Standalone by default (include_in_monthly = 0), with 1-tap Monthly Balance link toggle.
// Supports two-sided Expenses (Pending <-> Cleared), Deposits, and dated Milestone Notes.
// Includes an idempotent once-per-isolate schema guard for zero-downtime upgrades.

import { ParsedLedgerItem } from "../domain/ledger-parser";
import {
  LedgerEntryFilter,
  LedgerEntryKind,
  LedgerEntryStatus,
  LedgerExpenseStatus,
  PaymentMethod,
  PersonalTrackerRecord,
  TrackerEntryRecord,
  TrackerHistoryPage,
  TrackerOverviewItem,
  TrackerSummary,
} from "../types/domain";
import { generateShortId } from "./client";
import { ensureColumns } from "./schema";

const ensuredTrackerDbs = new WeakSet<D1Database>();

export function normalizeTrackerTag(raw: string): { tag: string; name: string } {
  const cleaned = raw.trim().replace(/^#+/, "").replace(/\s+/g, " ");
  const safeName = cleaned || "Ledger";
  const slug = safeName
    .split(/\s+/)
    .map((part) => part.replace(/[^a-zA-Z0-9_-]+/g, ""))
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
  const tag = `#${slug || "Ledger"}`;
  return { tag, name: safeName };
}

export function trackerDisplayName(tracker: Pick<PersonalTrackerRecord, "name" | "tag">): string {
  const name = tracker.name?.trim();
  if (name) return name;
  return tracker.tag.replace(/^#+/, "") || "Ledger";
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
          include_in_monthly INTEGER NOT NULL DEFAULT 0,
          dashboard_message_id INTEGER,
          status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
      ),
      this.db.prepare(
        `CREATE INDEX IF NOT EXISTS idx_trackers_status ON personal_trackers(status, updated_at DESC)`
      ),
      this.db.prepare(
        `CREATE TABLE IF NOT EXISTS tracker_ledger_items (
          id TEXT PRIMARY KEY,
          tracker_id INTEGER NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('DEPOSIT', 'NOTE')),
          amount_paise INTEGER NOT NULL DEFAULT 0 CHECK (amount_paise >= 0),
          description TEXT NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'UPI',
          entry_date TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
      ),
      this.db.prepare(
        `CREATE INDEX IF NOT EXISTS idx_tli_tracker ON tracker_ledger_items(tracker_id, is_active, entry_date DESC)`
      ),
    ]);

    await ensureColumns(this.db, "transactions", [
      { name: "tracker_id", definition: "INTEGER" },
      { name: "ledger_status", definition: "TEXT NOT NULL DEFAULT 'PENDING'" },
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
    const displayName = params.name.trim().replace(/^#+/, "").replace(/\s+/g, " ") || norm.name;
    const budget = Math.max(0, Math.trunc(params.targetBudgetPaise ?? 0));
    // Standalone / isolated by default unless explicitly connected
    const includeMonthly = params.includeInMonthly === true ? 1 : 0;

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
    const { tag } = normalizeTrackerTag(trimmed);
    const withHash = trimmed.startsWith("#") ? trimmed.toLowerCase() : `#${trimmed.toLowerCase()}`;
    const plain = trimmed.replace(/^#+/, "").replace(/\s+/g, " ").toLowerCase();
    const statusClause = includeArchived ? "" : "AND status = 'ACTIVE'";
    return this.db
      .prepare(
        `SELECT * FROM personal_trackers
         WHERE (LOWER(tag) = ? OR LOWER(tag) = ? OR LOWER(name) = ?) ${statusClause}
         LIMIT 1`
      )
      .bind(withHash, tag.toLowerCase(), plain)
      .first<PersonalTrackerRecord>();
  }

  // Longest-prefix matcher for multi-word names like `/ledger Ajay Advocate 25000 Clerk Fee`
  async findByArgsPrefix(
    args: string[]
  ): Promise<{ tracker: PersonalTrackerRecord; consumedWords: number } | null> {
    if (args.length === 0) return null;
    await this.ensureSchema();
    const { results } = await this.db
      .prepare("SELECT * FROM personal_trackers WHERE status = 'ACTIVE'")
      .all<PersonalTrackerRecord>();
    if (results.length === 0) return null;

    const maxPrefix = Math.min(args.length, 6);
    for (let len = maxPrefix; len >= 1; len--) {
      const candidate = args.slice(0, len).join(" ").trim();
      const lowerPlain = candidate.replace(/^#+/, "").replace(/\s+/g, " ").toLowerCase();
      const lowerTag = normalizeTrackerTag(candidate).tag.toLowerCase();
      const hit = results.find(
        (t) => t.name.trim().toLowerCase() === lowerPlain || t.tag.toLowerCase() === lowerTag
      );
      if (hit) {
        return { tracker: hit, consumedWords: len };
      }
    }
    return null;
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
    const [trackersR, txAggR, itemAggR] = await this.db.batch([
      this.db
        .prepare("SELECT * FROM personal_trackers WHERE status = ? ORDER BY updated_at DESC, id DESC")
        .bind(status),
      this.db
        .prepare(
          `SELECT tracker_id,
                  COALESCE(SUM(amount_paise), 0) AS total_paise,
                  COALESCE(SUM(CASE WHEN COALESCE(ledger_status, 'PENDING') = 'CLEARED' THEN amount_paise ELSE 0 END), 0) AS cleared_paise,
                  COALESCE(SUM(CASE WHEN COALESCE(ledger_status, 'PENDING') != 'CLEARED' THEN amount_paise ELSE 0 END), 0) AS pending_paise,
                  COUNT(*) AS entry_count,
                  MAX(expense_date) AS last_date
           FROM transactions
           WHERE tracker_id IS NOT NULL AND is_active = 1
           GROUP BY tracker_id`
        ),
      this.db
        .prepare(
          `SELECT tracker_id,
                  COALESCE(SUM(CASE WHEN kind = 'DEPOSIT' THEN amount_paise ELSE 0 END), 0) AS deposited_paise,
                  COUNT(*) AS item_count,
                  MAX(entry_date) AS last_date
           FROM tracker_ledger_items
           WHERE is_active = 1
           GROUP BY tracker_id`
        ),
    ]);

    const txByTracker = new Map<
      number,
      {
        total_paise: number;
        cleared_paise: number;
        pending_paise: number;
        entry_count: number;
        last_date: string | null;
      }
    >();
    for (const row of txAggR.results as {
      tracker_id: number;
      total_paise: number;
      cleared_paise: number;
      pending_paise: number;
      entry_count: number;
      last_date: string | null;
    }[]) {
      txByTracker.set(Number(row.tracker_id), {
        total_paise: Number(row.total_paise ?? 0),
        cleared_paise: Number(row.cleared_paise ?? 0),
        pending_paise: Number(row.pending_paise ?? 0),
        entry_count: Number(row.entry_count ?? 0),
        last_date: row.last_date ?? null,
      });
    }

    const itemByTracker = new Map<
      number,
      { deposited_paise: number; item_count: number; last_date: string | null }
    >();
    for (const row of itemAggR.results as {
      tracker_id: number;
      deposited_paise: number;
      item_count: number;
      last_date: string | null;
    }[]) {
      itemByTracker.set(Number(row.tracker_id), {
        deposited_paise: Number(row.deposited_paise ?? 0),
        item_count: Number(row.item_count ?? 0),
        last_date: row.last_date ?? null,
      });
    }

    return (trackersR.results as PersonalTrackerRecord[]).map((t) => {
      const tx = txByTracker.get(t.id);
      const it = itemByTracker.get(t.id);
      const lastDate =
        tx?.last_date && it?.last_date
          ? tx.last_date >= it.last_date
            ? tx.last_date
            : it.last_date
          : tx?.last_date ?? it?.last_date ?? null;
      return {
        ...t,
        total_paise: tx?.total_paise ?? 0,
        cleared_paise: tx?.cleared_paise ?? 0,
        pending_paise: tx?.pending_paise ?? 0,
        deposited_paise: it?.deposited_paise ?? 0,
        entry_count: (tx?.entry_count ?? 0) + (it?.item_count ?? 0),
        last_entry_date: lastDate,
      };
    });
  }

  async addLedgerItem(params: {
    trackerId: number;
    kind: "DEPOSIT" | "NOTE";
    amountPaise: number;
    description: string;
    entryDate: string;
    paymentMethod?: PaymentMethod;
  }): Promise<{ id: string; entry: TrackerEntryRecord }> {
    await this.ensureSchema();
    const id = generateShortId(params.kind === "DEPOSIT" ? "LDP" : "LNT");
    const safeAmount = params.kind === "NOTE" ? 0 : Math.max(0, Math.trunc(params.amountPaise));
    const desc = params.description.trim() || (params.kind === "DEPOSIT" ? "Ledger Deposit" : "Note");
    const method: PaymentMethod = params.paymentMethod ?? "UPI";

    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO tracker_ledger_items (
             id, tracker_id, kind, amount_paise, description, payment_method, entry_date, is_active
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .bind(id, params.trackerId, params.kind, safeAmount, desc, method, params.entryDate),
      this.db
        .prepare("UPDATE personal_trackers SET updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(params.trackerId),
    ]);

    return {
      id,
      entry: {
        id,
        expense_date: params.entryDate,
        category: "General",
        description: desc,
        amount_paise: safeAmount,
        payment_method: method,
        has_receipt: false,
        kind: params.kind,
        ledger_status: params.kind,
      },
    };
  }

  async batchImportItems(params: {
    trackerId: number;
    createdByUserId: number;
    items: ParsedLedgerItem[];
    sourceChatId?: string | null;
    sourceThreadId?: number | null;
  }): Promise<{ txIds: string[]; itemIds: string[] }> {
    await this.ensureSchema();
    const txIds: string[] = [];
    const itemIds: string[] = [];
    const stmts: D1PreparedStatement[] = [];

    for (const item of params.items) {
      if (item.kind === "EXPENSE" && item.amountPaise > 0) {
        const txId = generateShortId("TX");
        txIds.push(txId);
        const status: LedgerExpenseStatus = item.status === "CLEARED" ? "CLEARED" : "PENDING";
        stmts.push(
          this.db
            .prepare(
              `INSERT INTO transactions (
                 id, event_id, tracker_id, paid_by_participant_id, created_by_user_id,
                 payment_source, payment_method, amount_paise, category, description,
                 is_personal, already_paid, split_mode, expense_date, approval_status,
                 source_chat_id, source_thread_id, is_active, ledger_status
               ) VALUES (?, NULL, ?, NULL, ?, 'PERSONAL', ?, ?, ?, ?, 1, 0, 'ALL', ?, 'APPROVED', ?, ?, 1, ?)`
            )
            .bind(
              txId,
              params.trackerId,
              params.createdByUserId,
              item.paymentMethod,
              item.amountPaise,
              item.category,
              item.description,
              item.entryDate,
              params.sourceChatId ?? null,
              params.sourceThreadId ?? null,
              status
            )
        );
      } else {
        const kind: "DEPOSIT" | "NOTE" = item.kind === "DEPOSIT" ? "DEPOSIT" : "NOTE";
        const itemId = generateShortId(kind === "DEPOSIT" ? "LDP" : "LNT");
        itemIds.push(itemId);
        stmts.push(
          this.db
            .prepare(
              `INSERT INTO tracker_ledger_items (
                 id, tracker_id, kind, amount_paise, description, payment_method, entry_date, is_active
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
            )
            .bind(
              itemId,
              params.trackerId,
              kind,
              kind === "NOTE" ? 0 : item.amountPaise,
              item.description,
              item.paymentMethod,
              item.entryDate
            )
        );
      }
    }

    stmts.push(
      this.db
        .prepare("UPDATE personal_trackers SET updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(params.trackerId)
    );

    for (let i = 0; i < stmts.length; i += 80) {
      await this.db.batch(stmts.slice(i, i + 80));
    }

    return { txIds, itemIds };
  }

  async undoBatchImport(txIds: string[], itemIds: string[]): Promise<number> {
    await this.ensureSchema();
    const stmts: D1PreparedStatement[] = [];
    for (const txId of txIds) {
      stmts.push(
        this.db.prepare("UPDATE transactions SET is_active = 0 WHERE id = ? AND is_active = 1").bind(txId)
      );
    }
    for (const itemId of itemIds) {
      stmts.push(
        this.db
          .prepare("UPDATE tracker_ledger_items SET is_active = 0 WHERE id = ? AND is_active = 1")
          .bind(itemId)
      );
    }
    if (stmts.length === 0) return 0;
    let total = 0;
    for (let i = 0; i < stmts.length; i += 80) {
      const results = await this.db.batch(stmts.slice(i, i + 80));
      total += results.reduce((sum, r) => sum + Number(r.meta.changes ?? 0), 0);
    }
    return total;
  }

  async getLedgerEntry(trackerId: number, entryId: string): Promise<TrackerEntryRecord | null> {
    await this.ensureSchema();
    const upper = entryId.toUpperCase();
    if (upper.startsWith("LDP-") || upper.startsWith("LNT-")) {
      const row = await this.db
        .prepare(
          `SELECT id, entry_date, kind, description, amount_paise, payment_method
           FROM tracker_ledger_items
           WHERE id = ? AND tracker_id = ? AND is_active = 1`
        )
        .bind(upper, trackerId)
        .first<{
          id: string;
          entry_date: string;
          kind: "DEPOSIT" | "NOTE";
          description: string;
          amount_paise: number;
          payment_method: string;
        }>();
      if (!row) return null;
      return {
        id: row.id,
        expense_date: row.entry_date,
        category: "General",
        description: row.description,
        amount_paise: Number(row.amount_paise),
        payment_method: row.payment_method,
        has_receipt: false,
        kind: row.kind,
        ledger_status: row.kind,
      };
    }

    const row = await this.db
      .prepare(
        `SELECT id, expense_date, category, description, amount_paise, payment_method,
                COALESCE(ledger_status, 'PENDING') AS ledger_status,
                CASE WHEN receipt_file_id IS NOT NULL THEN 1 ELSE 0 END AS has_receipt
         FROM transactions
         WHERE id = ? AND tracker_id = ? AND is_active = 1`
      )
      .bind(upper, trackerId)
      .first<{
        id: string;
        expense_date: string;
        category: string;
        description: string;
        amount_paise: number;
        payment_method: string;
        ledger_status: string;
        has_receipt: number;
      }>();
    if (!row) return null;
    const status: LedgerExpenseStatus = row.ledger_status === "CLEARED" ? "CLEARED" : "PENDING";
    return {
      id: row.id,
      expense_date: row.expense_date,
      category: row.category,
      description: row.description,
      amount_paise: Number(row.amount_paise),
      payment_method: row.payment_method,
      has_receipt: row.has_receipt === 1,
      kind: "EXPENSE",
      ledger_status: status,
    };
  }

  async toggleExpenseStatus(trackerId: number, txId: string): Promise<LedgerExpenseStatus | null> {
    await this.ensureSchema();
    const upper = txId.toUpperCase();
    const row = await this.db
      .prepare(
        "SELECT COALESCE(ledger_status, 'PENDING') AS ledger_status FROM transactions WHERE id = ? AND tracker_id = ? AND is_active = 1"
      )
      .bind(upper, trackerId)
      .first<{ ledger_status: string }>();
    if (!row) return null;

    const next: LedgerExpenseStatus = row.ledger_status === "CLEARED" ? "PENDING" : "CLEARED";
    await this.db.batch([
      this.db
        .prepare("UPDATE transactions SET ledger_status = ? WHERE id = ? AND tracker_id = ? AND is_active = 1")
        .bind(next, upper, trackerId),
      this.db
        .prepare("UPDATE personal_trackers SET updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(trackerId),
    ]);
    return next;
  }

  async setExpenseStatus(txId: string, status: LedgerExpenseStatus): Promise<boolean> {
    await this.ensureSchema();
    const res = await this.db
      .prepare("UPDATE transactions SET ledger_status = ? WHERE id = ? AND is_active = 1")
      .bind(status, txId.toUpperCase())
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  async setLedgerEntryActive(
    trackerId: number,
    entryId: string,
    active: boolean
  ): Promise<boolean> {
    await this.ensureSchema();
    const upper = entryId.toUpperCase();
    const target = active ? 1 : 0;
    const expected = active ? 0 : 1;
    if (upper.startsWith("LDP-") || upper.startsWith("LNT-")) {
      const [res] = await this.db.batch([
        this.db
          .prepare(
            "UPDATE tracker_ledger_items SET is_active = ? WHERE id = ? AND tracker_id = ? AND is_active = ?"
          )
          .bind(target, upper, trackerId, expected),
        this.db
          .prepare("UPDATE personal_trackers SET updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .bind(trackerId),
      ]);
      return (res.meta.changes ?? 0) > 0;
    }

    const [res] = await this.db.batch([
      this.db
        .prepare(
          "UPDATE transactions SET is_active = ? WHERE id = ? AND tracker_id = ? AND is_active = ?"
        )
        .bind(target, upper, trackerId, expected),
      this.db
        .prepare("UPDATE personal_trackers SET updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(trackerId),
    ]);
    return (res.meta.changes ?? 0) > 0;
  }

  async listHistoryPage(
    trackerId: number,
    page: number,
    pageSize = 6,
    filter: LedgerEntryFilter = "ALL"
  ): Promise<TrackerHistoryPage | null> {
    await this.ensureSchema();
    const tracker = await this.getById(trackerId, true);
    if (!tracker) return null;

    const filterClause =
      filter === "PENDING"
        ? "WHERE kind = 'EXPENSE' AND ledger_status = 'PENDING'"
        : filter === "CLEARED"
          ? "WHERE kind = 'EXPENSE' AND ledger_status = 'CLEARED'"
          : filter === "DEPOSIT"
            ? "WHERE kind = 'DEPOSIT'"
            : "";

    const unifiedCte = `
      WITH unified AS (
        SELECT id, expense_date AS entry_date, category, description, amount_paise, payment_method,
               CASE WHEN receipt_file_id IS NOT NULL THEN 1 ELSE 0 END AS has_receipt,
               'EXPENSE' AS kind,
               CASE WHEN COALESCE(ledger_status, 'PENDING') = 'CLEARED' THEN 'CLEARED' ELSE 'PENDING' END AS ledger_status,
               created_at
        FROM transactions
        WHERE tracker_id = ? AND is_active = 1
        UNION ALL
        SELECT id, entry_date, 'General' AS category, description, amount_paise, payment_method,
               0 AS has_receipt,
               kind,
               kind AS ledger_status,
               created_at
        FROM tracker_ledger_items
        WHERE tracker_id = ? AND is_active = 1
      )
    `;

    const agg = await this.db
      .prepare(
        `${unifiedCte}
         SELECT COUNT(*) AS filtered_count,
                COALESCE(SUM(CASE WHEN kind = 'EXPENSE' THEN amount_paise ELSE 0 END), 0) AS total_paise,
                COALESCE(SUM(CASE WHEN kind = 'EXPENSE' AND ledger_status = 'CLEARED' THEN amount_paise ELSE 0 END), 0) AS cleared_paise,
                COALESCE(SUM(CASE WHEN kind = 'EXPENSE' AND ledger_status = 'PENDING' THEN amount_paise ELSE 0 END), 0) AS pending_paise,
                COALESCE(SUM(CASE WHEN kind = 'DEPOSIT' THEN amount_paise ELSE 0 END), 0) AS deposited_paise
         FROM unified ${filterClause}`
      )
      .bind(trackerId, trackerId)
      .first<{
        filtered_count: number;
        total_paise: number;
        cleared_paise: number;
        pending_paise: number;
        deposited_paise: number;
      }>();

    const totalCount = Number(agg?.filtered_count ?? 0);
    const totalPaise = Number(agg?.total_paise ?? 0);
    const safePageSize = Math.max(1, Math.min(20, pageSize));
    const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));
    const safePage = Math.min(Math.max(1, Math.trunc(page || 1)), totalPages);
    const offset = (safePage - 1) * safePageSize;

    const { results } = await this.db
      .prepare(
        `${unifiedCte}
         SELECT id, entry_date, category, description, amount_paise, payment_method, has_receipt, kind, ledger_status
         FROM unified
         ${filterClause}
         ORDER BY entry_date DESC, created_at DESC
         LIMIT ? OFFSET ?`
      )
      .bind(trackerId, trackerId, safePageSize, offset)
      .all<{
        id: string;
        entry_date: string;
        category: string;
        description: string;
        amount_paise: number;
        payment_method: string;
        has_receipt: number;
        kind: LedgerEntryKind;
        ledger_status: LedgerEntryStatus;
      }>();

    const entries: TrackerEntryRecord[] = results.map((e) => ({
      id: e.id,
      expense_date: e.entry_date,
      category: e.category,
      description: e.description,
      amount_paise: Number(e.amount_paise),
      payment_method: e.payment_method,
      has_receipt: e.has_receipt === 1,
      kind: e.kind,
      ledger_status: e.ledger_status,
    }));

    return {
      tracker,
      entries,
      totalCount,
      totalPaise,
      clearedPaise: Number(agg?.cleared_paise ?? 0),
      pendingPaise: Number(agg?.pending_paise ?? 0),
      depositedPaise: Number(agg?.deposited_paise ?? 0),
      filter,
      page: safePage,
      totalPages,
    };
  }

  async getSummary(trackerId: number, yearMonth: string, limit = 8): Promise<TrackerSummary | null> {
    await this.ensureSchema();
    const tracker = await this.getById(trackerId, true);
    if (!tracker) return null;

    const [txAggR, itemAggR, monthR, entriesR] = await this.db.batch([
      this.db
        .prepare(
          `SELECT COALESCE(SUM(amount_paise), 0) AS total_paise,
                  COALESCE(SUM(CASE WHEN COALESCE(ledger_status, 'PENDING') = 'CLEARED' THEN amount_paise ELSE 0 END), 0) AS cleared_paise,
                  COALESCE(SUM(CASE WHEN COALESCE(ledger_status, 'PENDING') = 'CLEARED' THEN 1 ELSE 0 END), 0) AS cleared_count,
                  COALESCE(SUM(CASE WHEN COALESCE(ledger_status, 'PENDING') != 'CLEARED' THEN amount_paise ELSE 0 END), 0) AS pending_paise,
                  COALESCE(SUM(CASE WHEN COALESCE(ledger_status, 'PENDING') != 'CLEARED' THEN 1 ELSE 0 END), 0) AS pending_count,
                  COUNT(*) AS tx_count,
                  MIN(expense_date) AS first_date,
                  MAX(expense_date) AS last_date
           FROM transactions
           WHERE tracker_id = ? AND is_active = 1`
        )
        .bind(trackerId),
      this.db
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN kind = 'DEPOSIT' THEN amount_paise ELSE 0 END), 0) AS deposited_paise,
                  COALESCE(SUM(CASE WHEN kind = 'DEPOSIT' THEN 1 ELSE 0 END), 0) AS deposit_count,
                  COALESCE(SUM(CASE WHEN kind = 'NOTE' THEN 1 ELSE 0 END), 0) AS note_count,
                  MIN(entry_date) AS first_date,
                  MAX(entry_date) AS last_date
           FROM tracker_ledger_items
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
          `SELECT id, entry_date, category, description, amount_paise, payment_method, has_receipt, kind, ledger_status
           FROM (
             SELECT id, expense_date AS entry_date, category, description, amount_paise, payment_method,
                    CASE WHEN receipt_file_id IS NOT NULL THEN 1 ELSE 0 END AS has_receipt,
                    'EXPENSE' AS kind,
                    CASE WHEN COALESCE(ledger_status, 'PENDING') = 'CLEARED' THEN 'CLEARED' ELSE 'PENDING' END AS ledger_status,
                    created_at
             FROM transactions
             WHERE tracker_id = ? AND is_active = 1
             UNION ALL
             SELECT id, entry_date, 'General' AS category, description, amount_paise, payment_method,
                    0 AS has_receipt,
                    kind,
                    kind AS ledger_status,
                    created_at
             FROM tracker_ledger_items
             WHERE tracker_id = ? AND is_active = 1
           )
           ORDER BY entry_date DESC, created_at DESC
           LIMIT ?`
        )
        .bind(trackerId, trackerId, limit),
    ]);

    const txAgg = (txAggR.results[0] as {
      total_paise: number;
      cleared_paise: number;
      cleared_count: number;
      pending_paise: number;
      pending_count: number;
      tx_count: number;
      first_date: string | null;
      last_date: string | null;
    } | undefined) ?? {
      total_paise: 0,
      cleared_paise: 0,
      cleared_count: 0,
      pending_paise: 0,
      pending_count: 0,
      tx_count: 0,
      first_date: null,
      last_date: null,
    };

    const itemAgg = (itemAggR.results[0] as {
      deposited_paise: number;
      deposit_count: number;
      note_count: number;
      first_date: string | null;
      last_date: string | null;
    } | undefined) ?? {
      deposited_paise: 0,
      deposit_count: 0,
      note_count: 0,
      first_date: null,
      last_date: null,
    };

    const month = (monthR.results[0] as { month_paise: number } | undefined) ?? { month_paise: 0 };

    const entries = (entriesR.results as {
      id: string;
      entry_date: string;
      category: string;
      description: string;
      amount_paise: number;
      payment_method: string;
      has_receipt: number;
      kind: LedgerEntryKind;
      ledger_status: LedgerEntryStatus;
    }[]).map<TrackerEntryRecord>((e) => ({
      id: e.id,
      expense_date: e.entry_date,
      category: e.category,
      description: e.description,
      amount_paise: Number(e.amount_paise),
      payment_method: e.payment_method,
      has_receipt: e.has_receipt === 1,
      kind: e.kind,
      ledger_status: e.ledger_status,
    }));

    const totalPaise = Number(txAgg.total_paise ?? 0);
    const clearedPaise = Number(txAgg.cleared_paise ?? 0);
    const clearedCount = Number(txAgg.cleared_count ?? 0);
    const pendingPaise = Number(txAgg.pending_paise ?? 0);
    const pendingCount = Number(txAgg.pending_count ?? 0);
    const depositedPaise = Number(itemAgg.deposited_paise ?? 0);
    const depositCount = Number(itemAgg.deposit_count ?? 0);
    const noteCount = Number(itemAgg.note_count ?? 0);
    const entryCount = Number(txAgg.tx_count ?? 0) + depositCount + noteCount;

    const firstDate =
      txAgg.first_date && itemAgg.first_date
        ? txAgg.first_date <= itemAgg.first_date
          ? txAgg.first_date
          : itemAgg.first_date
        : txAgg.first_date ?? itemAgg.first_date ?? null;
    const lastDate =
      txAgg.last_date && itemAgg.last_date
        ? txAgg.last_date >= itemAgg.last_date
          ? txAgg.last_date
          : itemAgg.last_date
        : txAgg.last_date ?? itemAgg.last_date ?? null;

    return {
      tracker,
      totalPaise,
      thisMonthPaise: Number(month.month_paise ?? 0),
      entryCount,
      firstDate,
      lastDate,
      recentEntries: entries,
      clearedPaise,
      clearedCount,
      pendingPaise,
      pendingCount,
      depositedPaise,
      depositCount,
      noteCount,
      netBalancePaise: depositedPaise - totalPaise,
      pendingVsDepositPaise: depositedPaise - pendingPaise,
    };
  }

  async exportRows(trackerId: number): Promise<
    {
      id: string;
      expense_date: string;
      entry_kind: LedgerEntryKind;
      ledger_status: LedgerEntryStatus;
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
        `SELECT id, entry_date, entry_kind, ledger_status, category, description, payment_method, amount_paise, has_receipt
         FROM (
           SELECT id, expense_date AS entry_date, 'EXPENSE' AS entry_kind,
                  CASE WHEN COALESCE(ledger_status, 'PENDING') = 'CLEARED' THEN 'CLEARED' ELSE 'PENDING' END AS ledger_status,
                  category, description, payment_method, amount_paise,
                  CASE WHEN receipt_file_id IS NOT NULL THEN 1 ELSE 0 END AS has_receipt,
                  created_at
           FROM transactions
           WHERE tracker_id = ? AND is_active = 1
           UNION ALL
           SELECT id, entry_date, kind AS entry_kind, kind AS ledger_status,
                  'General' AS category, description, payment_method, amount_paise,
                  0 AS has_receipt,
                  created_at
           FROM tracker_ledger_items
           WHERE tracker_id = ? AND is_active = 1
         )
         ORDER BY entry_date ASC, created_at ASC`
      )
      .bind(trackerId, trackerId)
      .all<{
        id: string;
        entry_date: string;
        entry_kind: LedgerEntryKind;
        ledger_status: LedgerEntryStatus;
        category: string;
        description: string;
        payment_method: string;
        amount_paise: number;
        has_receipt: number;
      }>();

    return results.map((r) => ({
      id: r.id,
      expense_date: r.entry_date,
      entry_kind: r.entry_kind,
      ledger_status: r.ledger_status,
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

  // Soft Detach: converts all active expense entries back to standard Personal (tracker_id = NULL),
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
        .prepare("UPDATE transactions SET tracker_id = NULL, mirror_message_id = NULL WHERE tracker_id = ? AND is_active = 1")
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

    let safeThreadId: number | null = previousThreadId ?? null;
    if (safeThreadId !== null) {
      const conflict = await this.db
        .prepare("SELECT id FROM personal_trackers WHERE thread_id = ? AND id != ?")
        .bind(safeThreadId, trackerId)
        .first<{ id: number }>();
      if (conflict) {
        safeThreadId = null;
      }
    }

    const stmts: D1PreparedStatement[] = [
      this.db
        .prepare(
          `UPDATE personal_trackers
           SET status = 'ACTIVE',
               thread_id = COALESCE(thread_id, ?),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        )
        .bind(safeThreadId, trackerId),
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

  // Permanent Delete: either keeps expense entries as standard Personal or soft-archives all entries,
  // removes ledger-specific deposits/notes, and permanently removes the ledger record.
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
            .prepare("UPDATE transactions SET tracker_id = NULL, mirror_message_id = NULL, is_active = 0 WHERE tracker_id = ?")
            .bind(trackerId)
        : this.db
            .prepare("UPDATE transactions SET tracker_id = NULL, mirror_message_id = NULL WHERE tracker_id = ?")
            .bind(trackerId);

    await this.db.batch([
      txStmt,
      this.db.prepare("DELETE FROM tracker_ledger_items WHERE tracker_id = ?").bind(trackerId),
      this.db.prepare("DELETE FROM personal_trackers WHERE id = ?").bind(trackerId),
    ]);

    return {
      tracker,
      affectedCount: Number(agg?.cnt ?? 0),
      affectedTotalPaise: Number(agg?.total ?? 0),
    };
  }
}
