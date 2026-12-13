// Daily Maintenance & Alerts Cron (0 9 * * * UTC)
// Prunes operational tables and executes the cadence-respecting periodic reminders pass.

import { pruneOperationalTables } from "../db/client";
import { WorkspaceRepo } from "../db/workspace";
import { runPeriodicRemindersPass } from "../services/reminders";
import { TelegramClient } from "../services/telegram";
import { Env } from "../types/env";

export async function runDailyRemindersJob(env: Env, tg: TelegramClient): Promise<void> {
  try {
    await pruneOperationalTables(env.DB);
  } catch (err) {
    console.error("Daily prune failed:", err);
  }

  const ws = await new WorkspaceRepo(env.DB).get();
  if (!ws.supergroup_id || !ws.topic_reminders) return;

  await runPeriodicRemindersPass({ env, tg, ws });
}
