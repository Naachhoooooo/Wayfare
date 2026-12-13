import { EventRecord, EventStats, EventStatus, ParticipantRecord, UserRecord } from "../types/domain";
import { displayHandle } from "../domain/money";

export function normalizeAlias(raw: string): string {
  const clean = raw
    .replace(/^@/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "");
  return clean || "member";
}

export class EventsRepo {
  constructor(private db: D1Database) {}

  async getById(eventId: number, includeArchived = false): Promise<EventRecord | null> {
    const sql = includeArchived
      ? "SELECT * FROM events WHERE id = ?"
      : "SELECT * FROM events WHERE id = ? AND status != 'ARCHIVED'";
    return this.db.prepare(sql).bind(eventId).first<EventRecord>();
  }

  async getByTag(tag: string, includeArchived = false): Promise<EventRecord | null> {
    const normalized = tag.startsWith("#") ? tag.toLowerCase() : `#${tag.toLowerCase()}`;
    const sql = includeArchived
      ? "SELECT * FROM events WHERE LOWER(tag) = ?"
      : "SELECT * FROM events WHERE LOWER(tag) = ? AND status != 'ARCHIVED'";
    return this.db.prepare(sql).bind(normalized).first<EventRecord>();
  }

  async getByThreadId(threadId: number, includeArchived = false): Promise<EventRecord | null> {
    const sql = includeArchived
      ? "SELECT * FROM events WHERE thread_id = ?"
      : "SELECT * FROM events WHERE thread_id = ? AND status != 'ARCHIVED'";
    return this.db.prepare(sql).bind(threadId).first<EventRecord>();
  }

  async listActive(): Promise<EventRecord[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM events WHERE status = 'ACTIVE' ORDER BY created_at DESC")
      .all<EventRecord>();
    return results;
  }

  async createEventFromTopic(params: {
    tag: string;
    name: string;
    threadId: number;
    ownerUser: UserRecord;
  }): Promise<{ event: EventRecord; custodian: ParticipantRecord }> {
    const existing = await this.getByThreadId(params.threadId, true);
    if (existing) {
      await this.db
        .prepare("UPDATE events SET tag = ?, name = ?, status = 'ACTIVE' WHERE id = ?")
        .bind(params.tag, params.name, existing.id)
        .run();
      const custodian = await this.ensureUserParticipant(existing.id, params.ownerUser);
      if (!existing.custodian_participant_id) {
        await this.db
          .prepare("UPDATE events SET custodian_participant_id = ? WHERE id = ?")
          .bind(custodian.id, existing.id)
          .run();
      }
      return {
        event: {
          ...existing,
          tag: params.tag,
          name: params.name,
          status: "ACTIVE",
          custodian_participant_id: existing.custodian_participant_id ?? custodian.id,
        },
        custodian,
      };
    }

    const inserted = await this.db
      .prepare(
        `INSERT INTO events (tag, name, thread_id, target_budget_paise, ledger_version, status)
         VALUES (?, ?, ?, 0, 0, 'ACTIVE')`
      )
      .bind(params.tag, params.name, params.threadId)
      .run();

    const eventId = inserted.meta.last_row_id as number;
    const custodian = await this.ensureUserParticipant(eventId, params.ownerUser);
    await this.db
      .prepare("UPDATE events SET custodian_participant_id = ? WHERE id = ?")
      .bind(custodian.id, eventId)
      .run();

    return {
      event: {
        id: eventId,
        tag: params.tag,
        name: params.name,
        thread_id: params.threadId,
        custodian_participant_id: custodian.id,
        target_budget_paise: 0,
        ledger_version: 0,
        status: "ACTIVE",
        last_kitty_alert_at: null,
      },
      custodian,
    };
  }

  async renameByThreadId(threadId: number, newName: string): Promise<EventRecord | null> {
    const event = await this.getByThreadId(threadId);
    if (!event) return null;
    const newTag = newName.startsWith("#") ? newName.split(/\s+/)[0] : event.tag;
    await this.db
      .prepare("UPDATE events SET tag = ?, name = ? WHERE id = ?")
      .bind(newTag, newName, event.id)
      .run();
    return { ...event, tag: newTag, name: newName };
  }

  async setStatus(eventId: number, status: EventStatus): Promise<void> {
    await this.db.prepare("UPDATE events SET status = ? WHERE id = ?").bind(status, eventId).run();
  }

  async ensureUserParticipant(eventId: number, user: UserRecord): Promise<ParticipantRecord> {
    const byUser = await this.db
      .prepare("SELECT * FROM event_participants WHERE event_id = ? AND user_id = ?")
      .bind(eventId, user.id)
      .first<ParticipantRecord>();
    if (byUser) {
      if (byUser.is_active === 0) {
        await this.db.prepare("UPDATE event_participants SET is_active = 1 WHERE id = ?").bind(byUser.id).run();
      }
      return { ...byUser, is_active: 1 };
    }

    const label = displayHandle(user.username, user.first_name);
    const alias = normalizeAlias(user.username || user.first_name);

    // If a virtual member already exists with the same alias, promote seamlessly without losing history
    const virtualMatch = await this.db
      .prepare("SELECT * FROM event_participants WHERE event_id = ? AND alias = ?")
      .bind(eventId, alias)
      .first<ParticipantRecord>();

    if (virtualMatch) {
      await this.db
        .prepare(
          `UPDATE event_participants
           SET kind = 'USER', user_id = ?, display_name = ?, is_active = 1
           WHERE id = ?`
        )
        .bind(user.id, label, virtualMatch.id)
        .run();
      return { ...virtualMatch, kind: "USER", user_id: user.id, display_name: label, is_active: 1 };
    }

    const inserted = await this.db
      .prepare(
        `INSERT INTO event_participants (event_id, kind, user_id, display_name, alias, is_active)
         VALUES (?, 'USER', ?, ?, ?, 1)
         RETURNING *`
      )
      .bind(eventId, user.id, label, alias)
      .first<ParticipantRecord>();

    if (!inserted) throw new Error("Failed to insert user participant");
    return inserted;
  }

  // Ensures a participant row exists for a Collab Event Group submitter without activating them until owner approves
  async ensurePendingUserParticipant(eventId: number, user: UserRecord): Promise<ParticipantRecord> {
    const byUser = await this.db
      .prepare("SELECT * FROM event_participants WHERE event_id = ? AND user_id = ?")
      .bind(eventId, user.id)
      .first<ParticipantRecord>();
    if (byUser) return byUser;

    const label = displayHandle(user.username, user.first_name);
    const alias = normalizeAlias(user.username || user.first_name);

    const existingByAlias = await this.db
      .prepare("SELECT * FROM event_participants WHERE event_id = ? AND alias = ?")
      .bind(eventId, alias)
      .first<ParticipantRecord>();
    if (existingByAlias) return existingByAlias;

    const inserted = await this.db
      .prepare(
        `INSERT INTO event_participants (event_id, kind, user_id, display_name, alias, is_active)
         VALUES (?, 'USER', ?, ?, ?, 0)
         RETURNING *`
      )
      .bind(eventId, user.id, label, alias)
      .first<ParticipantRecord>();

    if (!inserted) throw new Error("Failed to insert pending participant");
    return inserted;
  }

  async addVirtualMembers(eventId: number, rawNames: string[]): Promise<ParticipantRecord[]> {
    const added: ParticipantRecord[] = [];
    for (const raw of rawNames) {
      const displayName = raw.trim();
      if (!displayName) continue;
      const alias = normalizeAlias(displayName);
      const row = await this.db
        .prepare(
          `INSERT INTO event_participants (event_id, kind, user_id, display_name, alias, is_active)
           VALUES (?, 'VIRTUAL', NULL, ?, ?, 1)
           ON CONFLICT(event_id, alias) DO UPDATE SET
             display_name = excluded.display_name,
             is_active = 1
           RETURNING *`
        )
        .bind(eventId, displayName, alias)
        .first<ParticipantRecord>();
      if (row) added.push(row);
    }
    return added;
  }

  async linkVirtualToUser(eventId: number, aliasInput: string, user: UserRecord): Promise<ParticipantRecord | null> {
    const alias = normalizeAlias(aliasInput);
    const label = displayHandle(user.username, user.first_name);
    return this.db
      .prepare(
        `UPDATE event_participants
         SET kind = 'USER', user_id = ?, display_name = ?, is_active = 1
         WHERE event_id = ? AND alias = ?
         RETURNING *`
      )
      .bind(user.id, label, eventId, alias)
      .first<ParticipantRecord>();
  }

  async listActiveParticipants(eventId: number): Promise<ParticipantRecord[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM event_participants WHERE event_id = ? AND is_active = 1 ORDER BY id ASC")
      .bind(eventId)
      .all<ParticipantRecord>();
    return results;
  }

  async findParticipantByAliasOrName(eventId: number, query: string): Promise<ParticipantRecord | null> {
    const alias = normalizeAlias(query);
    const lower = query.trim().toLowerCase();
    return this.db
      .prepare(
        `SELECT * FROM event_participants
         WHERE event_id = ? AND is_active = 1
           AND (alias = ? OR LOWER(display_name) = ? OR LOWER(display_name) = ?)
         LIMIT 1`
      )
      .bind(eventId, alias, lower, `@${alias}`)
      .first<ParticipantRecord>();
  }

  async findParticipantsByAliases(eventId: number, aliases: string[]): Promise<ParticipantRecord[]> {
    const clean = [...new Set(aliases.map(normalizeAlias))];
    if (clean.length === 0) return [];
    const placeholders = clean.map(() => "?").join(", ");
    const { results } = await this.db
      .prepare(
        `SELECT * FROM event_participants
         WHERE event_id = ? AND is_active = 1 AND alias IN (${placeholders})`
      )
      .bind(eventId, ...clean)
      .all<ParticipantRecord>();
    return results;
  }

  async getParticipantById(participantId: number): Promise<ParticipantRecord | null> {
    return this.db
      .prepare("SELECT * FROM event_participants WHERE id = ?")
      .bind(participantId)
      .first<ParticipantRecord>();
  }

  async setEventMuteReminders(eventId: number, userId: number, mute: boolean): Promise<void> {
    await this.db
      .prepare("UPDATE event_participants SET mute_reminders = ? WHERE event_id = ? AND user_id = ?")
      .bind(mute ? 1 : 0, eventId, userId)
      .run();
  }

  async getEventStats(eventId: number): Promise<EventStats> {
    const [txR, depR, swpR, setR] = await this.db.batch([
      this.db
        .prepare(
          "SELECT COUNT(*) as c, COALESCE(SUM(amount_paise), 0) as s FROM transactions WHERE event_id = ? AND is_active = 1 AND approval_status = 'APPROVED'"
        )
        .bind(eventId),
      this.db
        .prepare("SELECT COUNT(*) as c FROM pool_deposits WHERE event_id = ? AND is_active = 1")
        .bind(eventId),
      this.db
        .prepare("SELECT COUNT(*) as c FROM kitty_swaps WHERE event_id = ? AND is_active = 1")
        .bind(eventId),
      this.db
        .prepare("SELECT COUNT(*) as c FROM settlements WHERE event_id = ? AND status IN ('OPEN', 'SETTLED')")
        .bind(eventId),
    ]);

    const tx = (txR.results[0] as { c: number; s: number } | undefined) ?? { c: 0, s: 0 };
    const dep = (depR.results[0] as { c: number } | undefined) ?? { c: 0 };
    const swp = (swpR.results[0] as { c: number } | undefined) ?? { c: 0 };
    const set = (setR.results[0] as { c: number } | undefined) ?? { c: 0 };

    return {
      txCount: tx.c,
      txTotalPaise: tx.s,
      depositCount: dep.c,
      swapCount: swp.c,
      settlementCount: set.c,
    };
  }

  async hardWipe(eventId: number): Promise<void> {
    await this.db.batch([
      this.db.prepare("DELETE FROM reminders WHERE event_id = ?").bind(eventId),
      this.db.prepare("DELETE FROM settlements WHERE event_id = ?").bind(eventId),
      this.db.prepare("DELETE FROM budget_adjustments WHERE event_id = ?").bind(eventId),
      this.db.prepare("DELETE FROM kitty_swaps WHERE event_id = ?").bind(eventId),
      this.db.prepare("DELETE FROM pool_deposits WHERE event_id = ?").bind(eventId),
      this.db
        .prepare("DELETE FROM transaction_splits WHERE transaction_id IN (SELECT id FROM transactions WHERE event_id = ?)")
        .bind(eventId),
      this.db.prepare("DELETE FROM transactions WHERE event_id = ?").bind(eventId),
      this.db.prepare("DELETE FROM event_mirrors WHERE event_id = ?").bind(eventId),
      this.db.prepare("DELETE FROM event_participants WHERE event_id = ?").bind(eventId),
      this.db.prepare("DELETE FROM events WHERE id = ?").bind(eventId),
    ]);
  }
}
