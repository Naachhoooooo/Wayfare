// Personal Receivables / IOU Ledger Repository (Integer Paise Only)
// Includes an idempotent once-per-isolate schema guard so Workers deployed with
// plain `npx wrangler deploy` work immediately without manual migration steps.

import { IouPersonSummary, IouRepaymentSnapshot, PaymentMethod, PersonalIouRecord } from "../types/domain";
import { generateShortId } from "./client";
import { ensureColumns } from "./schema";

const ensuredDbs = new WeakSet<D1Database>();

export function normalizePersonKey(raw: string): string {
  return raw
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "");
}

export function iouRemainingPaise(iou: Pick<PersonalIouRecord, "amount_paise" | "paid_paise">): number {
  return Math.max(0, iou.amount_paise - iou.paid_paise);
}

export function groupIousByPerson(ious: PersonalIouRecord[]): IouPersonSummary[] {
  const map = new Map<string, IouPersonSummary>();
  for (const iou of ious) {
    const rem = iouRemainingPaise(iou);
    if (rem <= 0) continue;
    const existing = map.get(iou.person_key);
    if (existing) {
      existing.remainingPaise += rem;
      existing.openCount += 1;
    } else {
      map.set(iou.person_key, {
        personKey: iou.person_key,
        personLabel: iou.person_label,
        remainingPaise: rem,
        openCount: 1,
      });
    }
  }
  return [...map.values()].sort(
    (a, b) => b.remainingPaise - a.remainingPaise || a.personLabel.localeCompare(b.personLabel)
  );
}

export class IousRepo {
  constructor(private db: D1Database) {}

  async ensureSchema(): Promise<void> {
    if (ensuredDbs.has(this.db)) return;
    await this.db.batch([
      this.db.prepare(
        `CREATE TABLE IF NOT EXISTS personal_ious (
          id TEXT PRIMARY KEY,
          person_key TEXT NOT NULL,
          person_label TEXT NOT NULL,
          amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
          paid_paise INTEGER NOT NULL DEFAULT 0 CHECK (paid_paise >= 0),
          payment_method TEXT NOT NULL DEFAULT 'UPI' CHECK (payment_method IN ('UPI', 'CASH', 'CARD')),
          note TEXT NOT NULL,
          lent_date TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SETTLED', 'VOID')),
          settled_at DATETIME,
          last_reminded_at DATETIME,
          snoozed_until DATETIME,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
      ),
      this.db.prepare(
        `CREATE INDEX IF NOT EXISTS idx_ious_status_person ON personal_ious(status, person_key, created_at)`
      ),
    ]);
    await ensureColumns(this.db, "personal_ious", [
      { name: "last_reminded_at", definition: "DATETIME" },
      { name: "snoozed_until", definition: "DATETIME" },
      { name: "source_chat_id", definition: "TEXT" },
      { name: "source_message_id", definition: "INTEGER" },
    ]);
    ensuredDbs.add(this.db);
  }

  async create(params: {
    personLabel: string;
    amountPaise: number;
    paymentMethod: PaymentMethod;
    note: string;
    lentDate: string;
  }): Promise<PersonalIouRecord> {
    await this.ensureSchema();
    const id = generateShortId("IOU");
    const personLabel = params.personLabel.trim();
    const personKey = normalizePersonKey(personLabel) || "friend";
    const note = params.note.trim() || "Personal loan";

    await this.db
      .prepare(
        `INSERT INTO personal_ious (id, person_key, person_label, amount_paise, paid_paise, payment_method, note, lent_date, status)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?, 'OPEN')`
      )
      .bind(id, personKey, personLabel, params.amountPaise, params.paymentMethod, note, params.lentDate)
      .run();

    return {
      id,
      person_key: personKey,
      person_label: personLabel,
      amount_paise: params.amountPaise,
      paid_paise: 0,
      payment_method: params.paymentMethod,
      note,
      lent_date: params.lentDate,
      status: "OPEN",
      settled_at: null,
      created_at: new Date().toISOString(),
    };
  }

  async setMessages(id: string, chatId: string, messageId: number): Promise<void> {
    await this.ensureSchema();
    await this.db
      .prepare("UPDATE personal_ious SET source_chat_id = ?, source_message_id = ? WHERE id = ?")
      .bind(chatId, messageId, id.toUpperCase())
      .run();
  }

  async getById(id: string): Promise<PersonalIouRecord | null> {
    await this.ensureSchema();
    return this.db
      .prepare(
        `SELECT id, person_key, person_label, amount_paise, paid_paise, payment_method, note, lent_date, status, settled_at, source_chat_id, source_message_id, created_at
         FROM personal_ious WHERE id = ?`
      )
      .bind(id.toUpperCase())
      .first<PersonalIouRecord>();
  }

  async listOpen(personFilter?: string): Promise<PersonalIouRecord[]> {
    await this.ensureSchema();
    const key = personFilter ? normalizePersonKey(personFilter) : "";
    if (key) {
      const { results } = await this.db
        .prepare(
          `SELECT id, person_key, person_label, amount_paise, paid_paise, payment_method, note, lent_date, status, settled_at, created_at
           FROM personal_ious
           WHERE status = 'OPEN' AND (person_key = ? OR person_key LIKE ?)
           ORDER BY created_at DESC, id ASC`
        )
        .bind(key, `${key}%`)
        .all<PersonalIouRecord>();
      return results;
    }

    const { results } = await this.db
      .prepare(
        `SELECT id, person_key, person_label, amount_paise, paid_paise, payment_method, note, lent_date, status, settled_at, created_at
         FROM personal_ious
         WHERE status = 'OPEN'
         ORDER BY created_at DESC, id ASC`
      )
      .all<PersonalIouRecord>();
    return results;
  }

  async listOpenByPersonKey(personKey: string): Promise<PersonalIouRecord[]> {
    await this.ensureSchema();
    const key = normalizePersonKey(personKey);
    if (!key) return [];
    const { results } = await this.db
      .prepare(
        `SELECT id, person_key, person_label, amount_paise, paid_paise, payment_method, note, lent_date, status, settled_at, created_at
         FROM personal_ious
         WHERE status = 'OPEN' AND person_key = ?
         ORDER BY created_at ASC, id ASC`
      )
      .bind(key)
      .all<PersonalIouRecord>();
    return results;
  }

  // Resolves a /repaid person query unambiguously: exact person_key match wins first;
  // otherwise prefix match succeeds only when all matching open IOUs belong to one person_key.
  async resolveOpenPersonForRepayment(personQuery: string): Promise<
    | { status: "MATCH"; personKey: string; personLabel: string; ious: PersonalIouRecord[] }
    | { status: "AMBIGUOUS"; candidates: string[] }
    | { status: "NONE" }
  > {
    await this.ensureSchema();
    const key = normalizePersonKey(personQuery);
    if (!key) return { status: "NONE" };

    const exact = await this.listOpenByPersonKey(key);
    if (exact.length > 0) {
      return {
        status: "MATCH",
        personKey: exact[0].person_key,
        personLabel: exact[0].person_label,
        ious: exact,
      };
    }

    const { results } = await this.db
      .prepare(
        `SELECT id, person_key, person_label, amount_paise, paid_paise, payment_method, note, lent_date, status, settled_at, created_at
         FROM personal_ious
         WHERE status = 'OPEN' AND person_key LIKE ?
         ORDER BY created_at ASC, id ASC`
      )
      .bind(`${key}%`)
      .all<PersonalIouRecord>();

    if (results.length === 0) return { status: "NONE" };

    const distinctPeople = new Map<string, string>();
    for (const row of results) {
      if (!distinctPeople.has(row.person_key)) {
        distinctPeople.set(row.person_key, row.person_label);
      }
    }

    if (distinctPeople.size > 1) {
      return {
        status: "AMBIGUOUS",
        candidates: [...distinctPeople.values()].sort((a, b) => a.localeCompare(b)),
      };
    }

    return {
      status: "MATCH",
      personKey: results[0].person_key,
      personLabel: results[0].person_label,
      ious: results,
    };
  }

  async getEligiblePeriodicIous(cadenceHours: number, limit = 5): Promise<PersonalIouRecord[]> {
    if (cadenceHours <= 0) return [];
    await this.ensureSchema();
    const window = `-${cadenceHours} hours`;
    const { results } = await this.db
      .prepare(
        `SELECT id, person_key, person_label, amount_paise, paid_paise, payment_method, note, lent_date, status, settled_at, created_at
         FROM personal_ious
         WHERE status = 'OPEN'
           AND (snoozed_until IS NULL OR snoozed_until <= CURRENT_TIMESTAMP)
           AND COALESCE(last_reminded_at, created_at) < datetime('now', ?)
         ORDER BY created_at ASC, id ASC
         LIMIT ?`
      )
      .bind(window, limit)
      .all<PersonalIouRecord>();
    return results;
  }

  async snoozeIou(id: string, hours = 72): Promise<void> {
    await this.ensureSchema();
    const safeHours = Math.max(1, Math.trunc(hours));
    await this.db
      .prepare(
        `UPDATE personal_ious
         SET snoozed_until = datetime('now', ?),
             last_reminded_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'OPEN'`
      )
      .bind(`+${safeHours} hours`, id.toUpperCase())
      .run();
  }

  async markIousRemindedBatch(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.ensureSchema();
    await this.db.batch(
      ids.map((id) =>
        this.db
          .prepare(
            "UPDATE personal_ious SET last_reminded_at = CURRENT_TIMESTAMP, snoozed_until = NULL WHERE id = ?"
          )
          .bind(id.toUpperCase())
      )
    );
  }

  async markAllSettledForPerson(personKey: string): Promise<{
    personLabel: string;
    appliedPaise: number;
    settledCount: number;
    snapshots: IouRepaymentSnapshot[];
  } | null> {
    await this.ensureSchema();
    const list = await this.listOpenByPersonKey(personKey);
    if (list.length === 0) return null;

    let appliedPaise = 0;
    const snapshots: IouRepaymentSnapshot[] = [];
    const stmts: D1PreparedStatement[] = [];

    for (const iou of list) {
      const rem = iouRemainingPaise(iou);
      appliedPaise += rem;
      snapshots.push({
        id: iou.id,
        paid_paise: iou.paid_paise,
        status: iou.status,
        settled_at: iou.settled_at,
      });
      stmts.push(
        this.db
          .prepare(
            `UPDATE personal_ious
             SET paid_paise = amount_paise, status = 'SETTLED', settled_at = CURRENT_TIMESTAMP
             WHERE id = ? AND status = 'OPEN'`
          )
          .bind(iou.id)
      );
    }

    await this.db.batch(stmts);
    return {
      personLabel: list[0].person_label,
      appliedPaise,
      settledCount: list.length,
      snapshots,
    };
  }

  async getTotalOpenSummary(): Promise<{
    totalRemainingPaise: number;
    openCount: number;
    personCount: number;
  }> {
    await this.ensureSchema();
    const row = await this.db
      .prepare(
        `SELECT COALESCE(SUM(MAX(0, amount_paise - paid_paise)), 0) as total_rem,
                COUNT(*) as open_cnt,
                COUNT(DISTINCT person_key) as person_cnt
         FROM personal_ious
         WHERE status = 'OPEN'`
      )
      .first<{ total_rem: number; open_cnt: number; person_cnt: number }>();

    return {
      totalRemainingPaise: Number(row?.total_rem ?? 0),
      openCount: Number(row?.open_cnt ?? 0),
      personCount: Number(row?.person_cnt ?? 0),
    };
  }

  async cyclePaymentMethod(id: string): Promise<PersonalIouRecord | null> {
    await this.ensureSchema();
    const current = await this.getById(id);
    if (!current || current.status !== "OPEN") return null;

    const next: PaymentMethod =
      current.payment_method === "UPI" ? "CASH" : current.payment_method === "CASH" ? "CARD" : "UPI";

    await this.db
      .prepare("UPDATE personal_ious SET payment_method = ? WHERE id = ? AND status = 'OPEN'")
      .bind(next, current.id)
      .run();

    return { ...current, payment_method: next };
  }

  async markSettledWithSnapshot(id: string): Promise<{
    settled: PersonalIouRecord;
    appliedPaise: number;
    snapshot: IouRepaymentSnapshot;
  } | null> {
    await this.ensureSchema();
    const before = await this.getById(id);
    if (!before || before.status !== "OPEN") return null;

    const snapshot: IouRepaymentSnapshot = {
      id: before.id,
      paid_paise: before.paid_paise,
      status: before.status,
      settled_at: before.settled_at,
    };
    const appliedPaise = iouRemainingPaise(before);

    const res = await this.db
      .prepare(
        `UPDATE personal_ious
         SET paid_paise = amount_paise, status = 'SETTLED', settled_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'OPEN'`
      )
      .bind(before.id)
      .run();
    if ((res.meta.changes ?? 0) === 0) return null;

    const settled = await this.getById(before.id);
    if (!settled) return null;
    return { settled, appliedPaise, snapshot };
  }

  async markSettled(id: string): Promise<PersonalIouRecord | null> {
    const res = await this.markSettledWithSnapshot(id);
    return res ? res.settled : null;
  }

  async undoSettled(id: string): Promise<PersonalIouRecord | null> {
    await this.ensureSchema();
    const res = await this.db
      .prepare(
        `UPDATE personal_ious
         SET paid_paise = 0, status = 'OPEN', settled_at = NULL
         WHERE id = ? AND status = 'SETTLED'`
      )
      .bind(id.toUpperCase())
      .run();
    if ((res.meta.changes ?? 0) === 0) return null;
    return this.getById(id);
  }

  async voidIou(id: string): Promise<PersonalIouRecord | null> {
    await this.ensureSchema();
    const res = await this.db
      .prepare("UPDATE personal_ious SET status = 'VOID' WHERE id = ? AND status = 'OPEN'")
      .bind(id.toUpperCase())
      .run();
    if ((res.meta.changes ?? 0) === 0) return null;
    return this.getById(id);
  }

  async restoreIou(id: string): Promise<PersonalIouRecord | null> {
    await this.ensureSchema();
    const res = await this.db
      .prepare("UPDATE personal_ious SET status = 'OPEN', settled_at = NULL WHERE id = ? AND status = 'VOID'")
      .bind(id.toUpperCase())
      .run();
    if ((res.meta.changes ?? 0) === 0) return null;
    return this.getById(id);
  }

  async applyRepaymentToId(
    id: string,
    repaymentPaise: number
  ): Promise<{
    updated: PersonalIouRecord;
    appliedPaise: number;
    snapshots: IouRepaymentSnapshot[];
  } | null> {
    await this.ensureSchema();
    const current = await this.getById(id);
    if (!current || current.status !== "OPEN" || repaymentPaise <= 0) return null;

    const rem = iouRemainingPaise(current);
    const applied = Math.min(rem, repaymentPaise);
    const newPaid = current.paid_paise + applied;
    const settled = newPaid >= current.amount_paise;
    const snapshot: IouRepaymentSnapshot = {
      id: current.id,
      paid_paise: current.paid_paise,
      status: current.status,
      settled_at: current.settled_at,
    };

    await this.db
      .prepare(
        `UPDATE personal_ious
         SET paid_paise = ?,
             status = ?,
             settled_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE NULL END
         WHERE id = ? AND status = 'OPEN'`
      )
      .bind(newPaid, settled ? "SETTLED" : "OPEN", settled ? 1 : 0, current.id)
      .run();

    const updated = await this.getById(current.id);
    return updated ? { updated, appliedPaise: applied, snapshots: [snapshot] } : null;
  }

  // Applies a partial or full repayment FIFO across a single resolved person's oldest open IOUs.
  async applyRepaymentByPerson(
    personQuery: string,
    repaymentPaise: number
  ): Promise<{
    personLabel: string;
    appliedPaise: number;
    settledCount: number;
    updatedIds: string[];
    settledIds: string[];
    remainingForPersonPaise: number;
    snapshots: IouRepaymentSnapshot[];
  } | null> {
    await this.ensureSchema();
    if (repaymentPaise <= 0) return null;

    const resolved = await this.resolveOpenPersonForRepayment(personQuery);
    if (resolved.status !== "MATCH" || resolved.ious.length === 0) return null;

    const results = resolved.ious;
    let leftToApply = repaymentPaise;
    let totalApplied = 0;
    let settledCount = 0;
    const updatedIds: string[] = [];
    const settledIds: string[] = [];
    const snapshots: IouRepaymentSnapshot[] = [];
    const stmts: D1PreparedStatement[] = [];

    for (const iou of results) {
      if (leftToApply <= 0) break;
      const rem = iouRemainingPaise(iou);
      if (rem <= 0) continue;

      const applied = Math.min(rem, leftToApply);
      const newPaid = iou.paid_paise + applied;
      const settled = newPaid >= iou.amount_paise;

      snapshots.push({
        id: iou.id,
        paid_paise: iou.paid_paise,
        status: iou.status,
        settled_at: iou.settled_at,
      });

      stmts.push(
        this.db
          .prepare(
            `UPDATE personal_ious
             SET paid_paise = ?,
                 status = ?,
                 settled_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE NULL END
             WHERE id = ? AND status = 'OPEN'`
          )
          .bind(newPaid, settled ? "SETTLED" : "OPEN", settled ? 1 : 0, iou.id)
      );

      leftToApply -= applied;
      totalApplied += applied;
      if (settled) {
        settledCount += 1;
        settledIds.push(iou.id);
      }
      updatedIds.push(iou.id);
    }

    if (stmts.length === 0) return null;
    await this.db.batch(stmts);

    const remainingList = await this.listOpenByPersonKey(resolved.personKey);
    const remainingForPersonPaise = remainingList.reduce((acc, item) => acc + iouRemainingPaise(item), 0);

    return {
      personLabel: resolved.personLabel,
      appliedPaise: totalApplied,
      settledCount,
      updatedIds,
      settledIds,
      remainingForPersonPaise,
      snapshots,
    };
  }

  // Atomically reverts a /repaid batch back to each IOU's exact prior paid_paise/status.
  async restoreRepaymentSnapshots(snapshots: IouRepaymentSnapshot[]): Promise<number> {
    await this.ensureSchema();
    if (snapshots.length === 0) return 0;
    const stmts = snapshots.map((s) =>
      this.db
        .prepare(
          `UPDATE personal_ious
           SET paid_paise = ?, status = ?, settled_at = ?
           WHERE id = ? AND status != 'VOID'`
        )
        .bind(s.paid_paise, s.status, s.settled_at, s.id)
    );
    const results = await this.db.batch(stmts);
    return results.reduce((sum, res) => sum + Number(res.meta.changes ?? 0), 0);
  }
}
