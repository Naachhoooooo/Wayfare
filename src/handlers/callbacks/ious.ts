import { CB } from "../../config/constants";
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
  renderIouRecordedCard,
  renderIouRepaymentUndoneCard,
  renderManualReminderCard,
  renderOwedListCard,
} from "../../ui/cards";
import {
  individualIouKeyboard,
  iouClearedKeyboard,
  iouRecordedKeyboard,
  manualReminderKeyboard,
  owedPickerKeyboard,
} from "../../ui/keyboards";
import { restoreEntityById } from "./tx";

function parseIdPageAndMenu(raw: string): { id: string; page?: number; fromMainMenu: boolean } {
  const parts = raw.split(":");
  const id = parts[0];
  const parsedPage = parts[1] ? Number.parseInt(parts[1], 10) : Number.NaN;
  const fromMainMenu = parts[2] === "m" || parts[1] === "m";
  return {
    id,
    page: Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : undefined,
    fromMainMenu,
  };
}

function parsePageAndMenu(raw: string): { page: number; fromMainMenu: boolean } {
  const parts = raw.split(":");
  const parsedPage = Number.parseInt(parts[0], 10);
  return {
    page: Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1,
    fromMainMenu: parts[1] === "m",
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
    const { page: requestedPage, fromMainMenu } = parsePageAndMenu(data.slice(CB.IOU_LIST.length));
    const openIous = await ious.listOpen();
    const { markup, page, totalPages } = owedPickerKeyboard({
      ious: openIous,
      page: requestedPage,
      fromMainMenu,
    });
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderOwedListCard({ ious: openIous, page, totalPages }),
        ...(openIous.length > 0 || fromMainMenu ? { reply_markup: markup } : {}),
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Inspect single IOU from /owed picker
  if (data.startsWith(CB.IOU_VIEW)) {
    const { id, page, fromMainMenu } = parseIdPageAndMenu(data.slice(CB.IOU_VIEW.length));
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
        reply_markup: individualIouKeyboard(iou, page ?? 1, fromMainMenu),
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

  // Mark IOU fully repaid
  if (data.startsWith(CB.IOU_PAID)) {
    const { id, page, fromMainMenu } = parseIdPageAndMenu(data.slice(CB.IOU_PAID.length));
    const settled = await ious.markSettled(id);
    if (!settled) {
      await tg.answerCallbackQuery(cq.id, "Already repaid or removed.");
      return true;
    }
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
        reply_markup: iouClearedKeyboard(settled.id, page, fromMainMenu),
      });
    }
    ctx.waitUntil(
      Promise.all([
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
          details: `${settled.person_label} repaid ${formatINR(settled.amount_paise)} (${settled.note})`,
        }),
      ])
    );
    await tg.answerCallbackQuery(cq.id, "Marked repaid");
    return true;
  }

  // Undo repaid confirmation -> reopen IOU
  if (data.startsWith(CB.IOU_UNPAID)) {
    const { id, page, fromMainMenu } = parseIdPageAndMenu(data.slice(CB.IOU_UNPAID.length));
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
            ? individualIouKeyboard(reopened, page, fromMainMenu)
            : iouRecordedKeyboard(reopened),
      });
    }
    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
    await tg.answerCallbackQuery(cq.id, "Reopened");
    return true;
  }

  // Atomic Undo for /repaid partial or FIFO batch repayments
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
    };
    const restoredCount = await ious.restoreRepaymentSnapshots(payload.snapshots);
    if (msg) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderIouRepaymentUndoneCard({
          personLabel: payload.personLabel,
          revertedPaise: payload.appliedPaise,
          restoredCount: Math.max(1, restoredCount),
        }),
        reply_markup: {
          inline_keyboard: [[{ text: "View Owed to You", callback_data: CB.MENU_OWED }]],
        },
      });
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
      await tg.deleteMessage(msg.chat.id, msg.message_id);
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
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
    }
    await tg.answerCallbackQuery(cq.id, ok ? "Restored" : "Already active");
    return true;
  }

  // Post sounded manual reminder to Reminders topic for this IOU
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
    const remId = await reminders.createReminder({ kind: "MANUAL", title, amountPaise: rem });

    await tg.sendMessage({
      chat_id: ws.supergroup_id,
      message_thread_id: ws.topic_reminders,
      text: renderManualReminderCard({ title, amountPaise: rem }),
      reply_markup: manualReminderKeyboard(remId),
      silent: false,
    });
    await tg.answerCallbackQuery(cq.id, "Posted to Reminders");
    return true;
  }

  return false;
}
