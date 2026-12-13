// Daily Maintenance & Alerts Cron (0 9 * * * UTC)
// Strictly stays under <=12 subrequests with 72h alert cooldowns.

import { LOW_KITTY_BURN_THRESHOLD, REMINDER_COOLDOWN_HOURS } from "../config/constants";
import { pruneOperationalTables } from "../db/client";
import { LedgerRepo } from "../db/ledger";
import { RemindersRepo } from "../db/reminders";
import { WorkspaceRepo } from "../db/workspace";
import { TelegramClient } from "../services/telegram";
import { Env } from "../types/env";
import { renderLowKittyAlertCard, renderSplitReminderCard } from "../ui/cards";
import { splitReminderKeyboard } from "../ui/keyboards";

export async function runDailyRemindersJob(env: Env, tg: TelegramClient): Promise<void> {
  try {
    await pruneOperationalTables(env.DB);
  } catch (err) {
    console.error("Daily prune failed:", err);
  }

  const ws = await new WorkspaceRepo(env.DB).get();
  if (!ws.supergroup_id || !ws.topic_reminders) return;

  const ledger = new LedgerRepo(env.DB);
  const reminders = new RemindersRepo(env.DB);

  // 1. Single-query low-kitty candidates respecting 72h cooldown (eliminates N+1 loop!)
  const { results: lowKittyEvents } = await env.DB.prepare(
    `SELECT e.id
     FROM events e
     WHERE e.status = 'ACTIVE'
       AND (e.last_kitty_alert_at IS NULL OR e.last_kitty_alert_at < datetime('now', ?))
       AND EXISTS (SELECT 1 FROM pool_deposits d WHERE d.event_id = e.id AND d.is_active = 1)
     LIMIT 4`
  )
    .bind(`-${REMINDER_COOLDOWN_HOURS} hours`)
    .all<{ id: number }>();

  const alertedEventIds: number[] = [];
  for (const row of lowKittyEvents) {
    const summary = await ledger.getPoolSummary(row.id);
    if (!summary || summary.totalDeposited <= 0) continue;
    const burnRatio = summary.kittySpent / summary.totalDeposited;
    if (burnRatio >= LOW_KITTY_BURN_THRESHOLD || summary.upiLeft < 0 || summary.cashLeft < 0) {
      await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: ws.topic_reminders,
        text: renderLowKittyAlertCard(summary),
        silent: false, // Sounded alert
      });
      alertedEventIds.push(row.id);
    }
  }

  if (alertedEventIds.length > 0) {
    await env.DB.batch(
      alertedEventIds.map((id) =>
        env.DB.prepare("UPDATE events SET last_kitty_alert_at = CURRENT_TIMESTAMP WHERE id = ?").bind(id)
      )
    );
  }

  // 2. Opt-in unpaid split reminders (max 6 per run, 1 batched cooldown update)
  const eligible = await reminders.getEligibleUnpaidSplits();
  const remindedPids: number[] = [];
  for (const item of eligible) {
    await tg.sendMessage({
      chat_id: ws.supergroup_id,
      message_thread_id: ws.topic_reminders,
      text: renderSplitReminderCard({
        settlementId: item.settlement_id,
        eventTag: item.event_tag,
        debtorLabel: item.from_label,
        creditorLabel: item.to_label,
        amountPaise: item.amount_paise,
        createdAt: item.created_at,
        tone: ws.tone,
        isMuted: item.is_muted === 1,
      }),
      reply_markup: splitReminderKeyboard(item.settlement_id, item.amount_paise, item.is_muted === 1),
      silent: false, // Sounded reminder
    });
    remindedPids.push(item.from_participant_id);
  }

  await reminders.markParticipantsRemindedBatch(remindedPids);
}
