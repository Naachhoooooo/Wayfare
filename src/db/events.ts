import { EventRecord, EventStats, EventStatus, ParticipantRecord, UserRecord } from "../types/domain";
import { displayHandle } from "../domain/money";
import { escapeHTML } from "../ui/html";
import { UsersRepo } from "./users";

export function normalizeAlias(raw: string): string {
  const clean = raw
    .replace(/^@/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "");
  return clean || "member";
}

function parseNumericTelegramId(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d{5,15}$/.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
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

  // Ensures a participant row exists for a Collab Event Group submitter without activating them until approved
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

  async addMembersSmart(
    eventId: number,
    rawInputs: string[],
    usersRepo: UsersRepo
  ): Promise<{ added: ParticipantRecord[]; newlyActivated: ParticipantRecord[] }> {
    const added: ParticipantRecord[] = [];
    const newlyActivated: ParticipantRecord[] = [];

    for (const raw of rawInputs) {
      const token = raw.trim();
      if (!token) continue;

      const tgId = parseNumericTelegramId(token);
      if (tgId !== null) {
        const user = await usersRepo.ensureByTelegramId(tgId);
        const before = await this.db
          .prepare("SELECT is_active FROM event_participants WHERE event_id = ? AND user_id = ?")
          .bind(eventId, user.id)
          .first<{ is_active: number }>();
        const member = await this.ensureUserParticipant(eventId, user);
        added.push(member);
        if (!before || before.is_active === 0) newlyActivated.push(member);
        continue;
      }

      if (token.startsWith("@")) {
        const knownUser = await usersRepo.findByUsername(token);
        if (knownUser) {
          const before = await this.db
            .prepare("SELECT is_active FROM event_participants WHERE event_id = ? AND user_id = ?")
            .bind(eventId, knownUser.id)
            .first<{ is_active: number }>();
          const member = await this.ensureUserParticipant(eventId, knownUser);
          added.push(member);
          if (!before || before.is_active === 0) newlyActivated.push(member);
          continue;
        }
      }

      const alias = normalizeAlias(token);
      const before = await this.db
        .prepare("SELECT is_active FROM event_participants WHERE event_id = ? AND alias = ?")
        .bind(eventId, alias)
        .first<{ is_active: number }>();

      const row = await this.db
        .prepare(
          `INSERT INTO event_participants (event_id, kind, user_id, display_name, alias, is_active)
           VALUES (?, 'VIRTUAL', NULL, ?, ?, 1)
           ON CONFLICT(event_id, alias) DO UPDATE SET
             display_name = excluded.display_name,
             is_active = 1
           RETURNING *`
        )
        .bind(eventId, token, alias)
        .first<ParticipantRecord>();
      if (row) {
        added.push(row);
        if (!before || before.is_active === 0) newlyActivated.push(row);
      }
    }

    return { added, newlyActivated };
  }

  async findParticipantFlexible(
    eventId: number,
    query: string,
    includeInactive = false
  ): Promise<ParticipantRecord | null> {
    const trimmed = query.trim();
    if (!trimmed) return null;
    const activeClause = includeInactive ? "" : "AND ep.is_active = 1";

    const tgId = parseNumericTelegramId(trimmed);
    if (tgId !== null) {
      const byTg = await this.db
        .prepare(
          `SELECT ep.*
           FROM event_participants ep
           JOIN users u ON ep.user_id = u.id
           WHERE ep.event_id = ? ${activeClause} AND u.telegram_id = ?
           LIMIT 1`
        )
        .bind(eventId, tgId)
        .first<ParticipantRecord>();
      if (byTg) return byTg;
    }

    const alias = normalizeAlias(trimmed);
    const lower = trimmed.toLowerCase();
    const cleanUser = trimmed.replace(/^@/, "").toLowerCase();

    return this.db
      .prepare(
        `SELECT ep.*
         FROM event_participants ep
         LEFT JOIN users u ON ep.user_id = u.id
         WHERE ep.event_id = ? ${activeClause}
           AND (
             ep.alias = ?
             OR LOWER(ep.display_name) = ?
             OR LOWER(ep.display_name) = ?
             OR LOWER(u.username) = ?
           )
         LIMIT 1`
      )
      .bind(eventId, alias, lower, `@${alias}`, cleanUser)
      .first<ParticipantRecord>();
  }

  async removeMember(
    eventId: number,
    query: string,
    eventManagerParticipantId: number | null
  ): Promise<{ ok: true; member: ParticipantRecord } | { ok: false; reason: string }> {
    const member = await this.findParticipantFlexible(eventId, query, false);
    if (!member) {
      return { ok: false, reason: `No active event member matched <code>${escapeHTML(query)}</code>.` };
    }
    if (eventManagerParticipantId && member.id === eventManagerParticipantId) {
      return { ok: false, reason: `Cannot remove the Event Manager from the event.` };
    }

    await this.db
      .prepare("UPDATE event_participants SET is_active = 0 WHERE id = ?")
      .bind(member.id)
      .run();

    return { ok: true, member: { ...member, is_active: 0 } };
  }

  async mergeMember(
    eventId: number,
    sourceQuery: string,
    targetQuery: string,
    usersRepo: UsersRepo
  ): Promise<
    | { ok: true; mode: "MERGED" | "LINKED"; sourceLabel: string; targetMember: ParticipantRecord }
    | { ok: false; reason: string }
  > {
    const source = await this.findParticipantFlexible(eventId, sourceQuery, true);
    if (!source) {
      return { ok: false, reason: `No event member matched <code>${escapeHTML(sourceQuery)}</code>.` };
    }

    // 1. Check if target matches another participant already in this event -> full participant merge
    const existingTarget = await this.findParticipantFlexible(eventId, targetQuery, true);
    if (existingTarget && existingTarget.id !== source.id) {
      const sourceSplits = await this.db
        .prepare("SELECT transaction_id, amount_paise FROM transaction_splits WHERE participant_id = ?")
        .bind(source.id)
        .all<{ transaction_id: string; amount_paise: number }>();

      const stmts: D1PreparedStatement[] = [];

      // Merge splits safely (combine amount if target already shares the same transaction)
      for (const sp of sourceSplits.results) {
        stmts.push(
          this.db
            .prepare(
              `INSERT INTO transaction_splits (transaction_id, participant_id, amount_paise)
               VALUES (?, ?, ?)
               ON CONFLICT(transaction_id, participant_id) DO UPDATE SET
                 amount_paise = transaction_splits.amount_paise + excluded.amount_paise`
            )
            .bind(sp.transaction_id, existingTarget.id, sp.amount_paise)
        );
      }
      stmts.push(
        this.db.prepare("DELETE FROM transaction_splits WHERE participant_id = ?").bind(source.id),
        this.db
          .prepare("UPDATE transactions SET paid_by_participant_id = ? WHERE event_id = ? AND paid_by_participant_id = ?")
          .bind(existingTarget.id, eventId, source.id),
        this.db
          .prepare("UPDATE pool_deposits SET participant_id = ? WHERE event_id = ? AND participant_id = ?")
          .bind(existingTarget.id, eventId, source.id),
        this.db
          .prepare("UPDATE settlements SET status = 'SUPERSEDED' WHERE event_id = ? AND status = 'OPEN'")
          .bind(eventId),
        this.db
          .prepare("UPDATE settlements SET from_participant_id = ? WHERE event_id = ? AND status = 'SETTLED' AND from_participant_id = ?")
          .bind(existingTarget.id, eventId, source.id),
        this.db
          .prepare("UPDATE settlements SET to_participant_id = ? WHERE event_id = ? AND status = 'SETTLED' AND to_participant_id = ?")
          .bind(existingTarget.id, eventId, source.id),
        this.db
          .prepare("UPDATE event_participants SET is_active = 0 WHERE id = ?")
          .bind(source.id),
        this.db
          .prepare("UPDATE event_participants SET is_active = 1 WHERE id = ?")
          .bind(existingTarget.id),
        this.db
          .prepare("UPDATE events SET ledger_version = ledger_version + 1 WHERE id = ?")
          .bind(eventId)
      );

      await this.db.batch(stmts);
      return {
        ok: true,
        mode: "MERGED",
        sourceLabel: source.display_name,
        targetMember: { ...existingTarget, is_active: 1 },
      };
    }

    // 2. Otherwise link source member to a Telegram user via numeric Telegram ID or @username
    const tgId = parseNumericTelegramId(targetQuery);
    let targetUser: UserRecord | null = null;

    if (tgId !== null) {
      targetUser = await usersRepo.ensureByTelegramId(tgId, source.display_name);
    } else {
      targetUser = await usersRepo.findByUsername(targetQuery);
      if (!targetUser) {
        return {
          ok: false,
          reason: `Could not find Telegram user <code>${escapeHTML(targetQuery)}</code>. Ask them to interact with the bot first, or pass their numeric Telegram ID.`,
        };
      }
    }

    // Check if another participant in this event already uses this user_id
    const conflict = await this.db
      .prepare("SELECT * FROM event_participants WHERE event_id = ? AND user_id = ? AND id != ?")
      .bind(eventId, targetUser.id, source.id)
      .first<ParticipantRecord>();
    if (conflict) {
      return this.mergeMember(eventId, source.alias, conflict.alias, usersRepo);
    }

    const label = targetUser.username
      ? `@${targetUser.username}`
      : source.kind === "VIRTUAL" && !targetUser.first_name.startsWith("User ")
        ? targetUser.first_name
        : source.display_name;

    const updated = await this.db
      .prepare(
        `UPDATE event_participants
         SET kind = 'USER', user_id = ?, display_name = ?, is_active = 1
         WHERE id = ?
         RETURNING *`
      )
      .bind(targetUser.id, label, source.id)
      .first<ParticipantRecord>();

    if (!updated) {
      return { ok: false, reason: `Failed to link member <code>${escapeHTML(source.display_name)}</code>.` };
    }

    return {
      ok: true,
      mode: "LINKED",
      sourceLabel: source.display_name,
      targetMember: updated,
    };
  }

  async listActiveParticipants(eventId: number): Promise<ParticipantRecord[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM event_participants WHERE event_id = ? AND is_active = 1 ORDER BY id ASC")
      .bind(eventId)
      .all<ParticipantRecord>();
    return results;
  }

  async findParticipantByAliasOrName(eventId: number, query: string): Promise<ParticipantRecord | null> {
    return this.findParticipantFlexible(eventId, query, false);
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
