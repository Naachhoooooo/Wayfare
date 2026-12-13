import { Tone, WorkspaceConfig } from "../types/domain";

const DEFAULT_WORKSPACE: WorkspaceConfig = {
  id: 1,
  supergroup_id: null,
  topic_dashboard: null,
  topic_personal: null,
  topic_receipts: null,
  topic_audit_log: null,
  topic_reminders: null,
  dashboard_message_id: null,
  tone: "MINIMAL",
  bot_username: null,
};

export class WorkspaceRepo {
  constructor(private db: D1Database) {}

  async get(): Promise<WorkspaceConfig> {
    const row = await this.db
      .prepare("SELECT * FROM workspace_config WHERE id = 1")
      .first<WorkspaceConfig>();
    return row ?? DEFAULT_WORKSPACE;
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

  async setBotUsername(username: string): Promise<void> {
    await this.db
      .prepare("UPDATE workspace_config SET bot_username = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1")
      .bind(username)
      .run();
  }

  async setTone(tone: Tone): Promise<void> {
    await this.db
      .prepare("UPDATE workspace_config SET tone = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1")
      .bind(tone)
      .run();
  }
}
