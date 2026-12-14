import { CB, UNDO_TTL_SECONDS } from "../../config/constants";
import { ActionsRepo } from "../../db/actions";
import { IousRepo, iouRemainingPaise } from "../../db/ious";
import { RemindersRepo } from "../../db/reminders";
import { formatINR } from "../../domain/money";
import { logAuditEvent } from "../../services/audit";
import { refreshPinnedDashboard } from "../../services/dashboard";
import { TelegramClient } from "../../services/telegram";
import {
  EventMirrorRecord,
  IouRepaymentSnapshot,
  UserRecord,
  WorkspaceConfig,
} from "../../types/domain";
import { Env } from "../../types/env";
import { TelegramCallbackQuery } from "../../types/telegram";
import {
  renderIndividualIouCard,
  renderIouClearedCard,
  renderIouPersonCard,
  renderIouRecordedCard,
  renderIouReminderCard,
  renderIouRepaymentAppliedCard,
  renderIouRepaymentUndoneCard,
  renderOwedListCard,
} from "../../ui/cards";
import { escapeHTML } from "../../ui/html";
import {
  individualIouKeyboard,
  iouClearedKeyboard,
  iouPersonDetailKeyboard,
  iouRecordedKeyboard,
  iouReminderKeyboard,
  iouRepaymentUndoKeyboard,
  owedPickerKeyboard,
} from "../../ui/keyboards";
import { restoreEntityById } from "./tx";

function parseIdAndPage(raw: string): { id: string; page?: number } {
  const [id, pageStr] = raw.split(":");
  const parsedPage = pageStr ? Number.parseInt(pageStr, 10) : Number.NaN;
  return {
    id,
    page: Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : undefined,
  };
}

export async function handleIouCallbacks(params: {
  cq: TelegramCallbackQuery;
  data: string;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  actor: UserRecord;
  actorLabel: string;
  ownerActor: boolean;
  activeMirror: EventMirrorRecord | null;
}): Promise<boolean> {
  const { cq, data, env, tg, ctx, ws, actor, actorLabel, ownerActor } = params;
  if (!data.startsWith("io:")) return false;

  // Strictly private to Zone 1 Event Manager
  if (!ownerActor) {
    await tg.answerCallbackQuery(cq.id, "Event Manager only.", true);
    return true;
  }

  const msg = cq.message;
  const ious = new IousRepo(env.DB);

  if (data === CB.IOU_PAGE_NOOP) {
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Paginated /owed list navigation & refresh
  if (data.startsWith(CB.IOU_LIST)) {
    const requestedPage = Number.parseInt(data.slice(CB.IOU_LIST.length), 10) || 1;
    const openIous = await ious.listOpen();
    const { markup, page, totalPages } = owedPickerKeyboard({ ious: openIous, page: requestedPage });
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderOwedListCard({ ious: openIous, page, totalPages }),
        reply_markup: markup,
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Inspect person profile from person-grouped /owed picker
  if (data.startsWith(CB.IOU_PERSON)) {
    const { id: personKey, page } = parseIdAndPage(data.slice(CB.IOU_PERSON.length));
    const list = await ious.listOpenByPersonKey(personKey);
    if (list.length === 0) {
      await tg.answerCallbackQuery(cq.id, "No open IOUs left for this person.", true);
      return true;
    }
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderIouPersonCard({ personLabel: list[0].person_label, ious: list }),
        reply_markup: iouPersonDetailKeyboard({
          personKey: list[0].person_key,
          ious: list,
          page: page ?? 1,
        }),
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Mark all open IOUs for a person repaid (with 24h Undo Repayment)
  if (data.startsWith(CB.IOU_PERSON_PAID)) {
    const { id: personKey } = parseIdAndPage(data.slice(CB.IOU_PERSON_PAID.length));
    const res = await ious.markAllSettledForPerson(personKey);
    if (!res) {
      await tg.answerCallbackQuery(cq.id, "Already settled.", true);
      return true;
    }

    const actions = new ActionsRepo(env.DB);
    const reminders = new RemindersRepo(env.DB);
    const undoToken = await actions.stagePendingAction({
      actionType: "UNDO_IOU_REPAY",
      actorTelegramId: actor.telegram_id,
      payload: {
        personLabel: res.personLabel,
        appliedPaise: res.appliedPaise,
        snapshots: res.snapshots,
      },
      ttlSeconds: UNDO_TTL_SECONDS,
    });

    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderIouRepaymentAppliedCard({
          personLabel: res.personLabel,
          appliedPaise: res.appliedPaise,
          remainingForPersonPaise: 0,
          settledCount: res.settledCount,
        }),
        reply_markup: iouRepaymentUndoKeyboard(undoToken),
      });
    }

    ctx.waitUntil(
      Promise.all([
        ...res.snapshots.map((s) => reminders.clearByIouId(s.id)),
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "IOU_REPAY",
          actorUserId: actor.id,
          actorLabel,
          refType: "IOU",
          refId: res.snapshots[0]?.id,
          details: `settled all ${res.settledCount} IOUs (${formatINR(res.appliedPaise)}) for ${res.personLabel}`,
          undoAction: { code: "ACT", ref: undoToken },
        }),
      ])
    );
    await tg.answerCallbackQuery(cq.id, "All marked repaid");
    return true;
  }

  // Post actionable collection reminders for every open IOU of a person
  if (data.startsWith(CB.IOU_PERSON_REMIND)) {
    const personKey = data.slice(CB.IOU_PERSON_REMIND.length);
    const list = await ious.listOpenByPersonKey(personKey);
    if (list.length === 0) {
      await tg.answerCallbackQuery(cq.id, "No open IOUs left for this person.", true);
      return true;
    }
    if (!ws.supergroup_id || !ws.topic_reminders) {
      await tg.answerCallbackQuery(cq.id, "Run /config in your Supergroup first.", true);
      return true;
    }

    const reminders = new RemindersRepo(env.DB);
    const remindedIds: string[] = [];
    for (const iou of list.slice(0, 6)) {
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
        text: renderIouReminderCard({
          iou,
          cadenceHours: ws.reminder_cadence_hours,
          isPeriodic: false,
        }),
        reply_markup: iouReminderKeyboard({
          reminderId: remId,
          iouId: iou.id,
          remainingPaise: remPaise,
        }),
        silent: false,
      });
      remindedIds.push(iou.id);
    }
    await ious.markIousRemindedBatch(remindedIds);
    await tg.answerCallbackQuery(
      cq.id,
      `Posted ${remindedIds.length} reminder${remindedIds.length === 1 ? "" : "s"}`
    );
    return true;
  }

  // Inspect single IOU from /owed or person detail picker
  if (data.startsWith(CB.IOU_VIEW)) {
    const { id, page } = parseIdAndPage(data.slice(CB.IOU_VIEW.length));
    const iou = await ious.getById(id);
    if (!iou || iou.status !== "OPEN") {
      await tg.answerCallbackQuery(cq.id, "IOU already settled or removed.", true);
      return true;
    }
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderIndividualIouCard(iou),
        reply_markup: individualIouKeyboard(iou, page ?? 1),
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Cycle payment method on /lent card (UPI -> CASH -> CARD -> UPI)
  if (data.startsWith(CB.IOU_METHOD)) {
    const iouId = data.slice(CB.IOU_METHOD.length);
    const updated = await ious.cyclePaymentMethod(iouId);
    if (!updated) {
      await tg.answerCallbackQuery(cq.id, "IOU not open.", true);
      return true;
    }
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderIouRecordedCard(updated),
        reply_markup: iouRecordedKeyboard(updated),
      });
    }
    await tg.answerCallbackQuery(cq.id, `Method: ${updated.payment_method}`);
    return true;
  }

  // Mark IOU fully repaid (snapshot-preserving Undo protects prior partial repayments)
  if (data.startsWith(CB.IOU_PAID)) {
    const { id, page } = parseIdAndPage(data.slice(CB.IOU_PAID.length));
    const res = await ious.markSettledWithSnapshot(id);
    if (!res) {
      await tg.answerCallbackQuery(cq.id, "Already repaid or removed.");
      return true;
    }
    const { settled, appliedPaise, snapshot } = res;
    const actions = new ActionsRepo(env.DB);
    const undoToken = await actions.stagePendingAction({
      actionType: "UNDO_IOU_REPAY",
      actorTelegramId: actor.telegram_id,
      payload: {
        personLabel: settled.person_label,
        appliedPaise,
        snapshots: [snapshot],
        restoreCard: true,
        page,
      },
      ttlSeconds: UNDO_TTL_SECONDS,
    });
    const summary = await ious.getTotalOpenSummary();
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderIouClearedCard({
          iou: settled,
          openRemainingCount: summary.openCount,
          totalRemainingPaise: summary.totalRemainingPaise,
        }),
        reply_markup: iouClearedKeyboard(settled.id, page, undoToken),
      });
    }
    const reminders = new RemindersRepo(env.DB);
    ctx.waitUntil(
      Promise.all([
        reminders.clearByIouId(settled.id),
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "IOU_REPAY",
          actorUserId: actor.id,
          actorLabel,
          refType: "IOU",
          refId: settled.id,
          details: `${settled.person_label} repaid ${formatINR(appliedPaise)} (${settled.note})`,
          undoAction: { code: "ACT", ref: undoToken },
        }),
      ])
    );
    await tg.answerCallbackQuery(cq.id, "Marked repaid");
    return true;
  }

  // Undo repaid confirmation -> reopen IOU (legacy cards without snapshot token)
  if (data.startsWith(CB.IOU_UNPAID)) {
    const { id, page } = parseIdAndPage(data.slice(CB.IOU_UNPAID.length));
    const reopened = await ious.undoSettled(id);
    if (!reopened) {
      await tg.answerCallbackQuery(cq.id, "Could not reopen IOU.");
      return true;
    }
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: page !== undefined ? renderIndividualIouCard(reopened) : renderIouRecordedCard(reopened),
        reply_markup:
          page !== undefined
            ? individualIouKeyboard(reopened, page)
            : iouRecordedKeyboard(reopened),
      });
    }
    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
    await tg.answerCallbackQuery(cq.id, "Reopened");
    return true;
  }

  // Atomic Undo for /repaid partial, single-item, or FIFO batch repayments
  if (data.startsWith(CB.IOU_REPAY_UNDO)) {
    const token = data.slice(CB.IOU_REPAY_UNDO.length);
    const actions = new ActionsRepo(env.DB);
    const pending = await actions.consumePendingAction(token, cq.from.id);
    if (!pending || pending.action_type !== "UNDO_IOU_REPAY") {
      if (msg) {
        await tg.safeEditReplyMarkup({
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          reply_markup: { inline_keyboard: [] },
        });
      }
      await tg.answerCallbackQuery(cq.id, "Undo window expired or already undone.", true);
      return true;
    }

    const payload = JSON.parse(pending.payload_json) as {
      personLabel: string;
      appliedPaise: number;
      snapshots: IouRepaymentSnapshot[];
      restoreCard?: boolean;
      page?: number;
    };
    const restoredCount = await ious.restoreRepaymentSnapshots(payload.snapshots);
    if (msg) {
      const singleRestored =
        payload.restoreCard && payload.snapshots.length === 1
          ? await ious.getById(payload.snapshots[0].id)
          : null;
      if (singleRestored && singleRestored.status === "OPEN") {
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          text:
            payload.page !== undefined
              ? renderIndividualIouCard(singleRestored)
              : renderIouRecordedCard(singleRestored),
          reply_markup:
            payload.page !== undefined
              ? individualIouKeyboard(singleRestored, payload.page)
              : iouRecordedKeyboard(singleRestored),
        });
      } else {
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          text: renderIouRepaymentUndoneCard({
            personLabel: payload.personLabel,
            revertedPaise: payload.appliedPaise,
            restoredCount: Math.max(1, restoredCount),
          }),
          reply_markup: {
            inline_keyboard: [[{ text: "View Owed to You", callback_data: CB.DASH_OWED }]],
          },
        });
      }
    }
    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "IOU_REPAY_UNDO",
          actorUserId: actor.id,
          actorLabel,
          refType: "IOU",
          refId: payload.snapshots[0]?.id,
          details: `undid ${formatINR(payload.appliedPaise)} repayment from ${payload.personLabel}`,
        }),
      ])
    );
    await tg.answerCallbackQuery(cq.id, "Repayment undone");
    return true;
  }

  // Undo newly recorded IOU -> soft void + delete card + sounded Audit Log with Restore button
  if (data.startsWith(CB.IOU_UNDO)) {
    const iouId = data.slice(CB.IOU_UNDO.length);
    const voided = await ious.voidIou(iouId);
    if (!voided) {
      await tg.answerCallbackQuery(cq.id, "Already undone.");
      return true;
    }
    if (msg) {
      await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Removed · ${escapeHTML(voided.id)}</i>`);
    }
    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "IOU_UNDO",
          actorUserId: actor.id,
          actorLabel,
          refType: "IOU",
          refId: voided.id,
          includeRestore: true,
          details: `undid ${voided.id} (${formatINR(voided.amount_paise)}, ${voided.person_label})`,
        }),
      ])
    );
    await tg.answerCallbackQuery(cq.id, "Undone");
    return true;
  }

  // Restore voided IOU from Audit Log Restore button
  if (data.startsWith(CB.IOU_RESTORE)) {
    const iouId = data.slice(CB.IOU_RESTORE.length);
    const ok = await restoreEntityById({ env, tg, ws, actor, actorLabel, refId: iouId });
    if (ok && msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `${escapeHTML(msg.text || `Restored ${iouId}`)}\n<i>Restored by ${escapeHTML(actorLabel)}</i>`,
        reply_markup: { inline_keyboard: [] },
      });
    }
    await tg.answerCallbackQuery(cq.id, ok ? "Restored" : "Already active");
    return true;
  }

  // Post actionable IOU Collection Reminder to #Reminders topic
  if (data.startsWith(CB.IOU_REMIND)) {
    const iouId = data.slice(CB.IOU_REMIND.length);
    const iou = await ious.getById(iouId);
    if (!iou || iou.status !== "OPEN") {
      await tg.answerCallbackQuery(cq.id, "IOU not open.", true);
      return true;
    }
    if (!ws.supergroup_id || !ws.topic_reminders) {
      await tg.answerCallbackQuery(cq.id, "Run /config in your Supergroup first.", true);
      return true;
    }

    const rem = iouRemainingPaise(iou);
    const title = `Collect from ${iou.person_label} (${iou.note})`;
    const reminders = new RemindersRepo(env.DB);
    const remId = await reminders.createReminder({
      kind: "MANUAL",
      iouId: iou.id,
      title,
      amountPaise: rem,
    });

    await tg.sendMessage({
      chat_id: ws.supergroup_id,
      message_thread_id: ws.topic_reminders,
      text: renderIouReminderCard({
        iou,
        cadenceHours: ws.reminder_cadence_hours,
        isPeriodic: false,
      }),
      reply_markup: iouReminderKeyboard({
        reminderId: remId,
        iouId: iou.id,
        remainingPaise: rem,
      }),
      silent: false,
    });
    await ious.markIousRemindedBatch([iou.id]);
    await tg.answerCallbackQuery(cq.id, "Posted to Reminders");
    return true;
  }

  return false;
}
