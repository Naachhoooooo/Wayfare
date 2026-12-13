import { REMINDER_COOLDOWN_HOURS } from "../config/constants";

export interface EligibleSplitReminder {
  settlement_id: string;
  event_id: number;
  event_tag: string;
  from_participant_id: number;
  from_label: string;
  to_label: string;
  amount_paise: number;
  is_muted: number;
  created_at: string;
}

export interface StoredReminderRecord {
  id: number;
  event_id: number | null;
  settlement_id: string | null;
  iou_id: string | null;
  kind: "MANUAL" | "SPLIT_NUDGE" | "POOL_ALERT" | "BUDGET_ALERT";
  title: string;
  amount_paise: number;
  is_cleared: number;
  snoozed_until: string | null;
  last_reminded_at: string | null;
  created_at: string;
}

const ensuredReminderDbs = new WeakSet<D1Database>();

export class RemindersRepo {
  constructor(private db: D1Database) {}

  async ensureColumns(): Promise<void> {
    if (ensuredReminderDbs.has(this.db)) return;
    try {
      const { results } = await this.db
        .prepare("PRAGMA table_info(reminders)")
        .all<{ name: string }>();
      const cols = new Set(results.map((r) => r.name));
      if (!cols.has("iou_id")) {
        await this.db.prepare("ALTER TABLE reminders ADD COLUMN iou_id TEXT").run();
      }
      if (!cols.has("snoozed_until")) {
        await this.db.prepare("ALTER TABLE reminders ADD COLUMN snoozed_until DATETIME").run();
      }
      if (!cols.has("last_reminded_at")) {
        await this.db.prepare("ALTER TABLE reminders ADD COLUMN last_reminded_at DATETIME").run();
      }
    } catch {
      // Ignore concurrent column add
    }
    ensuredReminderDbs.add(this.db);
  }

  async createReminder(params: {
    eventId?: number;
    settlementId?: string;
    iouId?: string;
    kind: "MANUAL" | "SPLIT_NUDGE" | "POOL_ALERT" | "BUDGET_ALERT";
    title: string;
    amountPaise: number;
  }): Promise<number> {
    await this.ensureColumns();
    const res = await this.db
      .prepare(
        `INSERT INTO reminders (event_id, settlement_id, iou_id, kind, title, amount_paise, is_cleared, last_reminded_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP)`
      )
      .bind(
        params.eventId ?? null,
        params.settlementId ?? null,
        params.iouId ?? null,
        params.kind,
        params.title,
        params.amountPaise
      )
      .run();
    return res.meta.last_row_id as number;
  }

  async getById(reminderId: number): Promise<StoredReminderRecord | null> {
    await this.ensureColumns();
    return this.db
      .prepare("SELECT * FROM reminders WHERE id = ?")
      .bind(reminderId)
      .first<StoredReminderRecord>();
  }

  async clearReminder(reminderId: number): Promise<void> {
    await this.db.prepare("UPDATE reminders SET is_cleared = 1 WHERE id = ?").bind(reminderId).run();
  }

  async clearByIouId(iouId: string): Promise<void> {
    await this.ensureColumns();
    await this.db
      .prepare("UPDATE reminders SET is_cleared = 1 WHERE iou_id = ? AND is_cleared = 0")
      .bind(iouId.toUpperCase())
      .run();
  }

  async snoozeReminder(reminderId: number, hours = 72): Promise<void> {
    await this.ensureColumns();
    const safeHours = Math.max(1, Math.trunc(hours));
    await this.db
      .prepare(
        `UPDATE reminders
         SET snoozed_until = datetime('now', ?),
             last_reminded_at = CURRENT_TIMESTAMP
         WHERE id = ? AND is_cleared = 0`
      )
      .bind(`+${safeHours} hours`, reminderId)
      .run();
  }

  async getEligibleUnpaidSplits(cadenceHours = REMINDER_COOLDOWN_HOURS): Promise<EligibleSplitReminder[]> {
    if (cadenceHours <= 0) return [];
    const { results } = await this.db
      .prepare(
        `SELECT s.id as settlement_id, s.event_id, e.tag as event_tag,
                s.from_participant_id, pf.display_name as from_label,
                pt.display_name as to_label, s.amount_paise, s.is_muted, s.created_at
         FROM settlements s
         JOIN events e ON s.event_id = e.id
         JOIN event_participants pf ON s.from_participant_id = pf.id
         JOIN event_participants pt ON s.to_participant_id = pt.id
         LEFT JOIN users uf ON pf.user_id = uf.id
         WHERE s.status = 'OPEN'
           AND s.is_muted = 0
           AND e.status = 'ACTIVE'
           AND COALESCE(uf.reminder_opt_in, 1) = 1
           AND (pf.last_reminded_at IS NULL OR pf.last_reminded_at < datetime('now', ?))
         ORDER BY s.created_at ASC
         LIMIT 5`
      )
      .bind(`-${cadenceHours} hours`)
      .all<EligibleSplitReminder>();
    return results;
  }

  async getEligiblePeriodicManualReminders(cadenceHours: number, limit = 4): Promise<StoredReminderRecord[]> {
    if (cadenceHours <= 0) return [];
    await this.ensureColumns();
    const { results } = await this.db
      .prepare(
        `SELECT *
         FROM reminders
         WHERE is_cleared = 0
           AND kind = 'MANUAL'
           AND iou_id IS NULL
           AND (snoozed_until IS NULL OR snoozed_until <= CURRENT_TIMESTAMP)
           AND COALESCE(last_reminded_at, created_at) < datetime('now', ?)
         ORDER BY created_at ASC
         LIMIT ?`
      )
      .bind(`-${cadenceHours} hours`, limit)
      .all<StoredReminderRecord>();
    return results;
  }

  async markManualRemindersRemindedBatch(reminderIds: number[]): Promise<void> {
    if (reminderIds.length === 0) return;
    await this.ensureColumns();
    await this.db.batch(
      reminderIds.map((id) =>
        this.db
          .prepare("UPDATE reminders SET last_reminded_at = CURRENT_TIMESTAMP, snoozed_until = NULL WHERE id = ?")
          .bind(id)
      )
    );
  }

  async markParticipantsRemindedBatch(participantIds: number[]): Promise<void> {
    if (participantIds.length === 0) return;
    const unique = [...new Set(participantIds)];
    await this.db.batch(
      unique.map((pid) =>
        this.db
          .prepare("UPDATE event_participants SET last_reminded_at = CURRENT_TIMESTAMP WHERE id = ?")
          .bind(pid)
      )
    );
  }
}
