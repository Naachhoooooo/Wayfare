// Periodic Reminders Engine & Pinned #Reminders Settings Sync
// Designed to stay well under Cloudflare Worker subrequest limits (<=12 per pass).

import { LOW_KITTY_BURN_THRESHOLD, REMINDER_COOLDOWN_HOURS } from "../config/constants";
import { IousRepo, iouRemainingPaise } from "../db/ious";
import { LedgerRepo } from "../db/ledger";
import { RemindersRepo } from "../db/reminders";
import { UsersRepo } from "../db/users";
import { WorkspaceRepo } from "../db/workspace";
import { UserRecord, WorkspaceConfig } from "../types/domain";
import { Env } from "../types/env";
import {
  renderIouReminderCard,
  renderLowKittyAlertCard,
  renderManualReminderCard,
  renderRemindersSettingsCard,
  renderSplitReminderCard,
} from "../ui/cards";
import {
  iouReminderKeyboard,
  manualReminderKeyboard,
  remindersSettingsKeyboard,
  splitReminderKeyboard,
} from "../ui/keyboards";
import { getOwnerId } from "./security";
import { TelegramClient } from "./telegram";

export interface PeriodicRemindersOutcome {
  lowKittySent: number;
  splitsSent: number;
  iousSent: number;
  manualsSent: number;
  totalSent: number;
}

export async function runPeriodicRemindersPass(params: {
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
  ownerActor?: UserRecord | null;
}): Promise<PeriodicRemindersOutcome> {
  const { env, tg, ws } = params;
  const outcome: PeriodicRemindersOutcome = {
    lowKittySent: 0,
    splitsSent: 0,
    iousSent: 0,
    manualsSent: 0,
    totalSent: 0,
  };

  if (!ws.supergroup_id || !ws.topic_reminders) return outcome;

  const ledger = new LedgerRepo(env.DB);
  const reminders = new RemindersRepo(env.DB);
  const ious = new IousRepo(env.DB);
  const users = new UsersRepo(env.DB);

  const ownerTgId = getOwnerId(env);
  const owner =
    params.ownerActor ??
    (ownerTgId ? await users.findByTelegramId(ownerTgId) : null);

  const cadenceHours = ws.reminder_cadence_hours;
  const splitNudgesOn = owner ? owner.reminder_opt_in === 1 : true;
  const iouRemindersOn = ws.iou_reminders_enabled === 1;

  // Budget at most 8 Telegram sends per pass to stay strictly below CF subrequest caps.
  let remainingBudget = 8;

  // 1. Low Pool alerts (always respect 72h cooldown; up to 2 per pass)
  const { results: lowKittyEvents } = await env.DB.prepare(
    `SELECT e.id
     FROM events e
     WHERE e.status = 'ACTIVE'
       AND (e.last_kitty_alert_at IS NULL OR e.last_kitty_alert_at < datetime('now', ?))
       AND EXISTS (SELECT 1 FROM pool_deposits d WHERE d.event_id = e.id AND d.is_active = 1)
     LIMIT 3`
  )
    .bind(`-${REMINDER_COOLDOWN_HOURS} hours`)
    .all<{ id: number }>();

  const alertedEventIds: number[] = [];
  for (const row of lowKittyEvents) {
    if (remainingBudget <= 0) break;
    const summary = await ledger.getPoolSummary(row.id);
    if (!summary || summary.totalDeposited <= 0) continue;
    const burnRatio = summary.kittySpent / summary.totalDeposited;
    if (burnRatio >= LOW_KITTY_BURN_THRESHOLD || summary.upiLeft < 0 || summary.cashLeft < 0) {
      await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: ws.topic_reminders,
        text: renderLowKittyAlertCard(summary),
        silent: false,
      });
      alertedEventIds.push(row.id);
      outcome.lowKittySent += 1;
      remainingBudget -= 1;
    }
  }

  if (alertedEventIds.length > 0) {
    await env.DB.batch(
      alertedEventIds.map((id) =>
        env.DB.prepare("UPDATE events SET last_kitty_alert_at = CURRENT_TIMESTAMP WHERE id = ?").bind(id)
      )
    );
  }

  // If periodic reminders are turned OFF, skip periodic splits, IOUs & manual reminders.
  if (cadenceHours <= 0 || remainingBudget <= 0) {
    outcome.totalSent =
      outcome.lowKittySent + outcome.splitsSent + outcome.iousSent + outcome.manualsSent;
    return outcome;
  }

  // 2. Periodic unpaid split reminders
  if (splitNudgesOn && remainingBudget > 0) {
    const eligibleSplits = await reminders.getEligibleUnpaidSplits(cadenceHours);
    const remindedPids: number[] = [];
    for (const item of eligibleSplits) {
      if (remainingBudget <= 0) break;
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
          cadenceHours,
          isMuted: item.is_muted === 1,
        }),
        reply_markup: splitReminderKeyboard(item.settlement_id, item.amount_paise, item.is_muted === 1),
        silent: false,
      });
      remindedPids.push(item.from_participant_id);
      outcome.splitsSent += 1;
      remainingBudget -= 1;
    }
    await reminders.markParticipantsRemindedBatch(remindedPids);
  }

  // 3. Periodic open IOU collection reminders
  if (iouRemindersOn && remainingBudget > 0) {
    const eligibleIous = await ious.getEligiblePeriodicIous(cadenceHours, Math.min(4, remainingBudget));
    const remindedIouIds: string[] = [];
    for (const iou of eligibleIous) {
      if (remainingBudget <= 0) break;
      const remPaise = iouRemainingPaise(iou);
      if (remPaise <= 0) continue;
      const remId = await reminders.createReminder({
        kind: "MANUAL",
        iouId: iou.id,
        title: `Collect from ${iou.person_label} (${iou.note})`,
        amountPaise: remPaise,
      });
      await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: ws.topic_reminders,
        text: renderIouReminderCard({ iou, cadenceHours, isPeriodic: true }),
        reply_markup: iouReminderKeyboard({
          reminderId: remId,
          iouId: iou.id,
          remainingPaise: remPaise,
        }),
        silent: false,
      });
      remindedIouIds.push(iou.id);
      outcome.iousSent += 1;
      remainingBudget -= 1;
    }
    await ious.markIousRemindedBatch(remindedIouIds);
  }

  // 4. Periodic open manual reminders
  if (remainingBudget > 0) {
    const eligibleManuals = await reminders.getEligiblePeriodicManualReminders(
      cadenceHours,
      Math.min(3, remainingBudget)
    );
    const remindedManualIds: number[] = [];
    for (const rem of eligibleManuals) {
      if (remainingBudget <= 0) break;
      await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: ws.topic_reminders,
        text: renderManualReminderCard({
          title: rem.title,
          amountPaise: rem.amount_paise,
          createdAt: rem.created_at,
          cadenceHours,
          isPeriodic: true,
        }),
        reply_markup: manualReminderKeyboard(rem.id),
        silent: false,
      });
      remindedManualIds.push(rem.id);
      outcome.manualsSent += 1;
      remainingBudget -= 1;
    }
    await reminders.markManualRemindersRemindedBatch(remindedManualIds);
  }

  outcome.totalSent =
    outcome.lowKittySent + outcome.splitsSent + outcome.iousSent + outcome.manualsSent;
  return outcome;
}

// Updates (or posts & pins) the live Reminders Settings card inside the #Reminders topic.
export async function syncPinnedRemindersSettingsCard(params: {
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
  actor: UserRecord;
  forcePin?: boolean;
  notice?: string;
}): Promise<boolean> {
  const { env, tg, ws, actor, forcePin = false, notice } = params;
  if (!ws.supergroup_id || !ws.topic_reminders) return false;

  const existingId = ws.reminders_settings_message_id;
  if (!existingId && !forcePin) return false;

  const text = renderRemindersSettingsCard({
    cadenceHours: ws.reminder_cadence_hours,
    splitNudgesOn: actor.reminder_opt_in === 1,
    iouRemindersOn: ws.iou_reminders_enabled === 1,
    isPinnedInTopic: true,
    notice,
  });
  const replyMarkup = remindersSettingsKeyboard({
    cadenceHours: ws.reminder_cadence_hours,
    splitNudgesOn: actor.reminder_opt_in === 1,
    iouRemindersOn: ws.iou_reminders_enabled === 1,
    includeBackToConfig: false,
  });

  if (existingId) {
    const edited = await tg.safeEditMessageText({
      chat_id: ws.supergroup_id,
      message_id: existingId,
      text,
      reply_markup: replyMarkup,
    });
    if (edited.ok || edited.unchanged) {
      if (forcePin) {
        await tg.pinChatMessage(ws.supergroup_id, existingId);
      }
      return true;
    }
  }

  const sent = await tg.sendMessage({
    chat_id: ws.supergroup_id,
    message_thread_id: ws.topic_reminders,
    text,
    reply_markup: replyMarkup,
    silent: true,
  });

  if (sent.ok && sent.result?.message_id) {
    const newId = sent.result.message_id;
    await new WorkspaceRepo(env.DB).setRemindersSettingsMessageId(newId);
    await tg.pinChatMessage(ws.supergroup_id, newId);
    return true;
  }
  return false;
}
