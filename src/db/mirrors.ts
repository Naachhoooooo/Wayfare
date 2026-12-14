import { EventMirrorRecord, MirrorMode } from "../types/domain";
import { ensureColumns } from "./schema";

const ensuredMirrorDbs = new WeakSet<D1Database>();

export class MirrorsRepo {
  constructor(private db: D1Database) {}

  async ensureSchema(): Promise<void> {
    if (ensuredMirrorDbs.has(this.db)) return;
    await ensureColumns(this.db, "event_mirrors", [
      { name: "dashboard_message_id", definition: "INTEGER" },
      { name: "is_paused", definition: "INTEGER NOT NULL DEFAULT 0" },
    ]);
    ensuredMirrorDbs.add(this.db);
  }

  async ensureDashboardColumn(): Promise<void> {
    await this.ensureSchema();
  }

  async setDashboardMessageId(eventId: number, messageId: number): Promise<void> {
    await this.ensureSchema();
    await this.db
      .prepare("UPDATE event_mirrors SET dashboard_message_id = ?, updated_at = CURRENT_TIMESTAMP WHERE event_id = ?")
      .bind(messageId, eventId)
      .run();
  }

  async getByEventId(eventId: number): Promise<EventMirrorRecord | null> {
    await this.ensureSchema();
    return this.db
      .prepare("SELECT * FROM event_mirrors WHERE event_id = ? AND is_active = 1")
      .bind(eventId)
      .first<EventMirrorRecord>();
  }

  async getActiveByChatId(chatId: string): Promise<EventMirrorRecord | null> {
    await this.ensureSchema();
    return this.db
      .prepare("SELECT * FROM event_mirrors WHERE mirror_chat_id = ? AND is_active = 1")
      .bind(chatId)
      .first<EventMirrorRecord>();
  }

  async listActive(): Promise<EventMirrorRecord[]> {
    await this.ensureSchema();
    const { results } = await this.db
      .prepare("SELECT * FROM event_mirrors WHERE is_active = 1 ORDER BY updated_at DESC")
      .all<EventMirrorRecord>();
    return results;
  }

  async link(params: {
    eventId: number;
    mirrorChatId: string;
    mirrorTitle: string;
    mode: MirrorMode;
  }): Promise<EventMirrorRecord> {
    await this.ensureSchema();
    const row = await this.db
      .prepare(
        `INSERT INTO event_mirrors (event_id, mirror_chat_id, mirror_title, mode, is_active, is_paused, updated_at)
         VALUES (?, ?, ?, ?, 1, 0, CURRENT_TIMESTAMP)
         ON CONFLICT(event_id) DO UPDATE SET
           mirror_chat_id = excluded.mirror_chat_id,
           mirror_title = excluded.mirror_title,
           mode = excluded.mode,
           is_active = 1,
           is_paused = 0,
           updated_at = CURRENT_TIMESTAMP
         RETURNING *`
      )
      .bind(params.eventId, params.mirrorChatId, params.mirrorTitle, params.mode)
      .first<EventMirrorRecord>();

    if (!row) throw new Error("Failed to link Event Group mirror");
    return row;
  }

  // Race-free atomic live mode toggle for Mirror Manager
  async toggleModeAtomic(eventId: number): Promise<EventMirrorRecord | null> {
    await this.ensureSchema();
    return this.db
      .prepare(
        `UPDATE event_mirrors
         SET mode = CASE WHEN mode = 'READ_ONLY' THEN 'COLLAB' ELSE 'READ_ONLY' END,
             updated_at = CURRENT_TIMESTAMP
         WHERE event_id = ? AND is_active = 1
         RETURNING *`
      )
      .bind(eventId)
      .first<EventMirrorRecord>();
  }

  async setMode(eventId: number, mode: MirrorMode): Promise<EventMirrorRecord | null> {
    await this.ensureSchema();
    return this.db
      .prepare(
        `UPDATE event_mirrors
         SET mode = ?, updated_at = CURRENT_TIMESTAMP
         WHERE event_id = ? AND is_active = 1
         RETURNING *`
      )
      .bind(mode, eventId)
      .first<EventMirrorRecord>();
  }

  async togglePausedAtomic(eventId: number): Promise<EventMirrorRecord | null> {
    await this.ensureSchema();
    return this.db
      .prepare(
        `UPDATE event_mirrors
         SET is_paused = CASE WHEN COALESCE(is_paused, 0) = 1 THEN 0 ELSE 1 END,
             updated_at = CURRENT_TIMESTAMP
         WHERE event_id = ? AND is_active = 1
         RETURNING *`
      )
      .bind(eventId)
      .first<EventMirrorRecord>();
  }

  async setPaused(eventId: number, paused: boolean): Promise<EventMirrorRecord | null> {
    await this.ensureSchema();
    return this.db
      .prepare(
        `UPDATE event_mirrors
         SET is_paused = ?, updated_at = CURRENT_TIMESTAMP
         WHERE event_id = ? AND is_active = 1
         RETURNING *`
      )
      .bind(paused ? 1 : 0, eventId)
      .first<EventMirrorRecord>();
  }

  async setLastNotice(eventId: number, messageId: number): Promise<void> {
    await this.ensureSchema();
    await this.db
      .prepare(
        "UPDATE event_mirrors SET last_notice_msg_id = ?, last_notice_at = CURRENT_TIMESTAMP WHERE event_id = ?"
      )
      .bind(messageId, eventId)
      .run();
  }

  async migrateChatId(oldChatId: string, newChatId: string): Promise<void> {
    await this.ensureSchema();
    await this.db
      .prepare(
        "UPDATE event_mirrors SET mirror_chat_id = ?, updated_at = CURRENT_TIMESTAMP WHERE mirror_chat_id = ? AND is_active = 1"
      )
      .bind(newChatId, oldChatId)
      .run();
  }

  async unlinkByEventId(eventId: number): Promise<EventMirrorRecord | null> {
    await this.ensureSchema();
    return this.db
      .prepare(
        "UPDATE event_mirrors SET is_active = 0, is_paused = 0, updated_at = CURRENT_TIMESTAMP WHERE event_id = ? AND is_active = 1 RETURNING *"
      )
      .bind(eventId)
      .first<EventMirrorRecord>();
  }
}
