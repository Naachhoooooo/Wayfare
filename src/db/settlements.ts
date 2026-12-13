import { generateShortId } from "./client";
import { DebtTransfer, SettlementRecord } from "../types/domain";

export class SettlementsRepo {
  constructor(private db: D1Database) {}

  async listOpenForEvent(eventId: number): Promise<SettlementRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT s.id, s.event_id, e.tag as event_tag,
                s.from_participant_id, pf.display_name as from_label,
                s.to_participant_id, pt.display_name as to_label,
                s.amount_paise, s.status, s.is_muted, s.ledger_version, s.settled_at, s.created_at
         FROM settlements s
         JOIN events e ON s.event_id = e.id
         JOIN event_participants pf ON s.from_participant_id = pf.id
         JOIN event_participants pt ON s.to_participant_id = pt.id
         WHERE s.event_id = ? AND s.status = 'OPEN'
         ORDER BY s.amount_paise DESC, s.id ASC`
      )
      .bind(eventId)
      .all<SettlementRecord>();
    return results;
  }

  async countOpenForEvent(eventId: number): Promise<number> {
    const row = await this.db
      .prepare("SELECT COUNT(*) as cnt FROM settlements WHERE event_id = ? AND status = 'OPEN'")
      .bind(eventId)
      .first<{ cnt: number }>();
    return Number(row?.cnt ?? 0);
  }

  async getById(settlementId: string): Promise<SettlementRecord | null> {
    return this.db
      .prepare(
        `SELECT s.id, s.event_id, e.tag as event_tag,
                s.from_participant_id, pf.display_name as from_label,
                s.to_participant_id, pt.display_name as to_label,
                s.amount_paise, s.status, s.is_muted, s.ledger_version, s.settled_at, s.created_at
         FROM settlements s
         JOIN events e ON s.event_id = e.id
         JOIN event_participants pf ON s.from_participant_id = pf.id
         JOIN event_participants pt ON s.to_participant_id = pt.id
         WHERE s.id = ?`
      )
      .bind(settlementId)
      .first<SettlementRecord>();
  }

  async syncOpenTransfers(
    eventId: number,
    eventTag: string,
    transfers: DebtTransfer[],
    ledgerVersion: number
  ): Promise<SettlementRecord[]> {
    const existing = await this.listOpenForEvent(eventId);
    const sameSet =
      existing.length === transfers.length &&
      existing.every((ex) => ex.ledger_version === ledgerVersion) &&
      transfers.every((t) =>
        existing.some(
          (ex) =>
            ex.from_participant_id === t.fromParticipantId &&
            ex.to_participant_id === t.toParticipantId &&
            ex.amount_paise === t.amountPaise
        )
      );

    if (sameSet) return existing;

    const stmts: D1PreparedStatement[] = [
      this.db
        .prepare("UPDATE settlements SET status = 'SUPERSEDED' WHERE event_id = ? AND status = 'OPEN'")
        .bind(eventId),
    ];

    const nowIso = new Date().toISOString();
    const created: SettlementRecord[] = [];
    for (const t of transfers) {
      const id = generateShortId("SET");
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO settlements (id, event_id, from_participant_id, to_participant_id, amount_paise, status, is_muted, ledger_version)
             VALUES (?, ?, ?, ?, ?, 'OPEN', 0, ?)`
          )
          .bind(id, eventId, t.fromParticipantId, t.toParticipantId, t.amountPaise, ledgerVersion)
      );
      created.push({
        id,
        event_id: eventId,
        event_tag: eventTag,
        from_participant_id: t.fromParticipantId,
        from_label: t.fromLabel,
        to_participant_id: t.toParticipantId,
        to_label: t.toLabel,
        amount_paise: t.amountPaise,
        status: "OPEN",
        is_muted: 0,
        ledger_version: ledgerVersion,
        settled_at: null,
        created_at: nowIso,
      });
    }

    await this.db.batch(stmts);
    return created.sort((a, b) => b.amount_paise - a.amount_paise || a.id.localeCompare(b.id));
  }

  async toggleMute(settlementId: string): Promise<boolean | null> {
    const row = await this.db
      .prepare(
        `UPDATE settlements
         SET is_muted = CASE WHEN is_muted = 1 THEN 0 ELSE 1 END
         WHERE id = ? AND status = 'OPEN'
         RETURNING is_muted`
      )
      .bind(settlementId)
      .first<{ is_muted: number }>();
    if (!row) return null;
    return row.is_muted === 1;
  }

  // Atomic check: returns true only if transition OPEN -> SETTLED actually occurred
  async markPaid(settlementId: string): Promise<boolean> {
    const res = await this.db.batch([
      this.db
        .prepare(
          `UPDATE settlements
           SET status = 'SETTLED', settled_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'OPEN'`
        )
        .bind(settlementId),
      this.db
        .prepare("UPDATE reminders SET is_cleared = 1 WHERE settlement_id = ?")
        .bind(settlementId),
    ]);
    return (res[0].meta.changes ?? 0) > 0;
  }

  async undoPaid(settlementId: string, currentLedgerVersion: number): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE settlements
         SET status = 'OPEN', settled_at = NULL, ledger_version = ?
         WHERE id = ? AND status = 'SETTLED'`
      )
      .bind(currentLedgerVersion, settlementId)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }
}
