import { UserRecord } from "../types/domain";
import { TelegramUser } from "../types/telegram";

export class UsersRepo {
  constructor(private db: D1Database) {}

  async syncUser(user: TelegramUser): Promise<UserRecord> {
    const username = user.username ? user.username.trim() : null;
    const firstName = user.first_name.trim() || "User";

    const existing = await this.db
      .prepare("SELECT id, telegram_id, username, first_name, reminder_opt_in FROM users WHERE telegram_id = ?")
      .bind(user.id)
      .first<UserRecord>();

    if (existing && existing.username === username && existing.first_name === firstName) {
      return existing; // Avoid unnecessary D1 writes
    }

    const row = await this.db
      .prepare(
        `INSERT INTO users (telegram_id, username, first_name)
         VALUES (?, ?, ?)
         ON CONFLICT(telegram_id) DO UPDATE SET
           username = excluded.username,
           first_name = excluded.first_name
         RETURNING id, telegram_id, username, first_name, reminder_opt_in`
      )
      .bind(user.id, username, firstName)
      .first<UserRecord>();

    if (!row) throw new Error("Failed to sync Telegram user");
    return row;
  }

  async findByTelegramId(telegramId: number): Promise<UserRecord | null> {
    return this.db
      .prepare("SELECT id, telegram_id, username, first_name, reminder_opt_in FROM users WHERE telegram_id = ?")
      .bind(telegramId)
      .first<UserRecord>();
  }

  async ensureByTelegramId(telegramId: number, fallbackName?: string): Promise<UserRecord> {
    const existing = await this.findByTelegramId(telegramId);
    if (existing) return existing;

    const label = (fallbackName || `User ${telegramId}`).trim();
    const row = await this.db
      .prepare(
        `INSERT INTO users (telegram_id, username, first_name)
         VALUES (?, NULL, ?)
         ON CONFLICT(telegram_id) DO UPDATE SET
           first_name = users.first_name
         RETURNING id, telegram_id, username, first_name, reminder_opt_in`
      )
      .bind(telegramId, label)
      .first<UserRecord>();

    if (!row) throw new Error(`Failed to ensure Telegram user ${telegramId}`);
    return row;
  }

  async findByUsername(username: string): Promise<UserRecord | null> {
    const clean = username.replace(/^@/, "").trim().toLowerCase();
    if (!clean) return null;
    return this.db
      .prepare("SELECT id, telegram_id, username, first_name, reminder_opt_in FROM users WHERE LOWER(username) = ?")
      .bind(clean)
      .first<UserRecord>();
  }

  async setGlobalReminderOptIn(userId: number, optIn: boolean): Promise<void> {
    await this.db
      .prepare("UPDATE users SET reminder_opt_in = ? WHERE id = ?")
      .bind(optIn ? 1 : 0, userId)
      .run();
  }
}
