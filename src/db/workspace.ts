import { ReminderCadenceHours, WorkspaceConfig } from "../types/domain";

const ensuredWorkspaceDbs = new WeakSet<D1Database>();

const DEFAULT_WORKSPACE: WorkspaceConfig = {
  id: 1,
  supergroup_id: null,
  topic_dashboard: null,
  topic_personal: null,
  topic_receipts: null,
  topic_audit_log: null,
  topic_reminders: null,
  dashboard_message_id: null,
  dm_chat_id: null,
  dm_dashboard_message_id: null,
  bot_username: null,
  reminder_cadence_hours: 72,
  iou_reminders_enabled: 1,
  reminders_settings_message_id: null,
};

function normalizeCadence(val: unknown): ReminderCadenceHours {
  const n = Number(val);
  if (n === 0 || n === 24 || n === 72 || n === 168) return n;
  return 72;
}

export class WorkspaceRepo {
  constructor(private db: D1Database) {}

  async ensurePinColumns(): Promise<void> {
    if (ensuredWorkspaceDbs.has(this.db)) return;
    try {
      const { results } = await this.db
        .prepare("PRAGMA table_info(workspace_config)")
        .all<{ name: string }>();
      const cols = new Set(results.map((r) => r.name));
      if (!cols.has("dm_chat_id")) {
        await this.db.prepare("ALTER TABLE workspace_config ADD COLUMN dm_chat_id TEXT").run();
      }
      if (!cols.has("dm_dashboard_message_id")) {
        await this.db
          .prepare("ALTER TABLE workspace_config ADD COLUMN dm_dashboard_message_id INTEGER")
          .run();
      }
      if (!cols.has("reminder_cadence_hours")) {
        await this.db
          .prepare("ALTER TABLE workspace_config ADD COLUMN reminder_cadence_hours INTEGER NOT NULL DEFAULT 72")
          .run();
      }
      if (!cols.has("iou_reminders_enabled")) {
        await this.db
          .prepare("ALTER TABLE workspace_config ADD COLUMN iou_reminders_enabled INTEGER NOT NULL DEFAULT 1")
          .run();
      }
      if (!cols.has("reminders_settings_message_id")) {
        await this.db
          .prepare("ALTER TABLE workspace_config ADD COLUMN reminders_settings_message_id INTEGER")
          .run();
      }
    } catch {
      // Ignore if column already added concurrently
    }
    ensuredWorkspaceDbs.add(this.db);
  }

  async get(): Promise<WorkspaceConfig> {
    const row = await this.db
      .prepare("SELECT * FROM workspace_config WHERE id = 1")
      .first<WorkspaceConfig>();
    if (!row) return DEFAULT_WORKSPACE;
    return {
      ...DEFAULT_WORKSPACE,
      ...row,
      dm_chat_id: row.dm_chat_id ?? null,
      dm_dashboard_message_id: row.dm_dashboard_message_id ?? null,
      reminder_cadence_hours: normalizeCadence(row.reminder_cadence_hours),
      iou_reminders_enabled: row.iou_reminders_enabled === 0 ? 0 : 1,
      reminders_settings_message_id: row.reminders_settings_message_id ?? null,
    };
  }

  async saveProvisionedTopics(params: {
    supergroupId: string;
    topicDashboard: number;
    topicPersonal: number;
    topicReceipts: number;
    topicAuditLog: number;
    topicReminders: number;
    dashboardMessageId: number | null;
    botUsername: string | null;
  }): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO workspace_config (
           id, supergroup_id, topic_dashboard, topic_personal, topic_receipts,
           topic_audit_log, topic_reminders, dashboard_message_id, bot_username, updated_at
         ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(id) DO UPDATE SET
           supergroup_id = excluded.supergroup_id,
           topic_dashboard = excluded.topic_dashboard,
           topic_personal = excluded.topic_personal,
           topic_receipts = excluded.topic_receipts,
           topic_audit_log = excluded.topic_audit_log,
           topic_reminders = excluded.topic_reminders,
           dashboard_message_id = COALESCE(excluded.dashboard_message_id, workspace_config.dashboard_message_id),
           bot_username = COALESCE(excluded.bot_username, workspace_config.bot_username),
           updated_at = CURRENT_TIMESTAMP`
      )
      .bind(
        params.supergroupId,
        params.topicDashboard,
        params.topicPersonal,
        params.topicReceipts,
        params.topicAuditLog,
        params.topicReminders,
        params.dashboardMessageId,
        params.botUsername
      )
      .run();
  }

  async setDashboardMessageId(messageId: number): Promise<void> {
    await this.db
      .prepare("UPDATE workspace_config SET dashboard_message_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1")
      .bind(messageId)
      .run();
  }

  async setDmDashboard(dmChatId: string, messageId: number): Promise<void> {
    await this.ensurePinColumns();
    await this.db
      .prepare(
        `INSERT INTO workspace_config (id, dm_chat_id, dm_dashboard_message_id, updated_at)
         VALUES (1, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(id) DO UPDATE SET
           dm_chat_id = excluded.dm_chat_id,
           dm_dashboard_message_id = excluded.dm_dashboard_message_id,
           updated_at = CURRENT_TIMESTAMP`
      )
      .bind(dmChatId, messageId)
      .run();
  }

  async setDmChatId(dmChatId: string): Promise<void> {
    await this.ensurePinColumns();
    await this.db
      .prepare(
        `INSERT INTO workspace_config (id, dm_chat_id, updated_at)
         VALUES (1, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(id) DO UPDATE SET
           dm_chat_id = excluded.dm_chat_id,
           updated_at = CURRENT_TIMESTAMP`
      )
      .bind(dmChatId)
      .run();
  }

  async setReminderCadence(hours: ReminderCadenceHours): Promise<void> {
    await this.ensurePinColumns();
    await this.db
      .prepare(
        `INSERT INTO workspace_config (id, reminder_cadence_hours, updated_at)
         VALUES (1, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(id) DO UPDATE SET
           reminder_cadence_hours = excluded.reminder_cadence_hours,
           updated_at = CURRENT_TIMESTAMP`
      )
      .bind(hours)
      .run();
  }

  async setIouRemindersEnabled(enabled: boolean): Promise<void> {
    await this.ensurePinColumns();
    await this.db
      .prepare(
        `INSERT INTO workspace_config (id, iou_reminders_enabled, updated_at)
         VALUES (1, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(id) DO UPDATE SET
           iou_reminders_enabled = excluded.iou_reminders_enabled,
           updated_at = CURRENT_TIMESTAMP`
      )
      .bind(enabled ? 1 : 0)
      .run();
  }

  async setRemindersSettingsMessageId(messageId: number): Promise<void> {
    await this.ensurePinColumns();
    await this.db
      .prepare(
        `INSERT INTO workspace_config (id, reminders_settings_message_id, updated_at)
         VALUES (1, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(id) DO UPDATE SET
           reminders_settings_message_id = excluded.reminders_settings_message_id,
           updated_at = CURRENT_TIMESTAMP`
      )
      .bind(messageId)
      .run();
  }

  async setBotUsername(username: string): Promise<void> {
    await this.db
      .prepare("UPDATE workspace_config SET bot_username = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1")
      .bind(username)
      .run();
  }
}
