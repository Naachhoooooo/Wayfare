export interface Env {
  DB: D1Database;
  AI?: Ai;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  OWNER_TELEGRAM_ID: string;
  AI_MODEL?: string;
}
