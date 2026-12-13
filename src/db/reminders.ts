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

export class RemindersRepo {
  constructor(private db: D1Database) {}

  async createReminder(params: {
    eventId?: number;
    settlementId?: string;
    kind: "MANUAL" | "SPLIT_NUDGE" | "POOL_ALERT" | "BUDGET_ALERT";
    title: string;
    amountPaise: number;
  }): Promise<number> {
    const res = await this.db
      .prepare(
        `INSERT INTO reminders (event_id, settlement_id, kind, title, amount_paise, is_cleared)
         VALUES (?, ?, ?, ?, ?, 0)`
      )
      .bind(params.eventId ?? null, params.settlementId ?? null, params.kind, params.title, params.amountPaise)
      .run();
    return res.meta.last_row_id as number;
  }

  async clearReminder(reminderId: number): Promise<void> {
    await this.db.prepare("UPDATE reminders SET is_cleared = 1 WHERE id = ?").bind(reminderId).run();
  }

  async getEligibleUnpaidSplits(): Promise<EligibleSplitReminder[]> {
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
         LIMIT 6`
      )
      .bind(`-${REMINDER_COOLDOWN_HOURS} hours`)
      .all<EligibleSplitReminder>();
    return results;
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
