import { EventMirrorRecord, MirrorMode } from "../types/domain";

const ensuredMirrorDbs = new WeakSet<D1Database>();

export class MirrorsRepo {
  constructor(private db: D1Database) {}

  async ensureDashboardColumn(): Promise<void> {
    if (ensuredMirrorDbs.has(this.db)) return;
    try {
      const { results } = await this.db
        .prepare("PRAGMA table_info(event_mirrors)")
        .all<{ name: string }>();
      if (!results.some((r) => r.name === "dashboard_message_id")) {
        await this.db.prepare("ALTER TABLE event_mirrors ADD COLUMN dashboard_message_id INTEGER").run();
      }
    } catch {
      // Ignore if column already exists
    }
    ensuredMirrorDbs.add(this.db);
  }

  async setDashboardMessageId(eventId: number, messageId: number): Promise<void> {
    await this.ensureDashboardColumn();
    await this.db
      .prepare("UPDATE event_mirrors SET dashboard_message_id = ?, updated_at = CURRENT_TIMESTAMP WHERE event_id = ?")
      .bind(messageId, eventId)
      .run();
  }

  async getByEventId(eventId: number): Promise<EventMirrorRecord | null> {
    return this.db
      .prepare("SELECT * FROM event_mirrors WHERE event_id = ? AND is_active = 1")
      .bind(eventId)
      .first<EventMirrorRecord>();
  }

  async getActiveByChatId(chatId: string): Promise<EventMirrorRecord | null> {
    return this.db
      .prepare("SELECT * FROM event_mirrors WHERE mirror_chat_id = ? AND is_active = 1")
      .bind(chatId)
      .first<EventMirrorRecord>();
  }

  async link(params: {
    eventId: number;
    mirrorChatId: string;
    mirrorTitle: string;
    mode: MirrorMode;
  }): Promise<EventMirrorRecord> {
    const row = await this.db
      .prepare(
        `INSERT INTO event_mirrors (event_id, mirror_chat_id, mirror_title, mode, is_active, updated_at)
         VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
         ON CONFLICT(event_id) DO UPDATE SET
           mirror_chat_id = excluded.mirror_chat_id,
           mirror_title = excluded.mirror_title,
           mode = excluded.mode,
           is_active = 1,
           updated_at = CURRENT_TIMESTAMP
         RETURNING *`
      )
      .bind(params.eventId, params.mirrorChatId, params.mirrorTitle, params.mode)
      .first<EventMirrorRecord>();

    if (!row) throw new Error("Failed to link Event Group mirror");
    return row;
  }

  // Race-free atomic live mode toggle for M37B
  async toggleModeAtomic(eventId: number): Promise<EventMirrorRecord | null> {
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

  async setLastNotice(eventId: number, messageId: number): Promise<void> {
    await this.db
      .prepare(
        "UPDATE event_mirrors SET last_notice_msg_id = ?, last_notice_at = CURRENT_TIMESTAMP WHERE event_id = ?"
      )
      .bind(messageId, eventId)
      .run();
  }

  async migrateChatId(oldChatId: string, newChatId: string): Promise<void> {
    await this.db
      .prepare(
        "UPDATE event_mirrors SET mirror_chat_id = ?, updated_at = CURRENT_TIMESTAMP WHERE mirror_chat_id = ? AND is_active = 1"
      )
      .bind(newChatId, oldChatId)
      .run();
  }

  async unlinkByEventId(eventId: number): Promise<EventMirrorRecord | null> {
    return this.db
      .prepare(
        "UPDATE event_mirrors SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE event_id = ? AND is_active = 1 RETURNING *"
      )
      .bind(eventId)
      .first<EventMirrorRecord>();
  }
}
