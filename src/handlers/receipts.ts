import { RECEIPT_VERIFY_TTL_SECONDS } from "../config/constants";
import { ActionsRepo } from "../db/actions";
import { EventsRepo } from "../db/events";
import { LedgerRepo, TxRecord } from "../db/ledger";
import { MirrorsRepo } from "../db/mirrors";
import { UsersRepo } from "../db/users";
import { displayHandle } from "../domain/money";
import { logAuditEvent } from "../services/audit";
import { refreshTrackerPinnedDashboard } from "../services/dashboard";
import { editMirroredCard } from "../services/mirror";
import { getOwnerId, isOwner } from "../services/security";
import { TelegramClient } from "../services/telegram";
import { Env } from "../types/env";
import { EventMirrorRecord, ReceiptKind, WorkspaceConfig } from "../types/domain";
import { TelegramMessage } from "../types/telegram";
import {
  renderPendingReceiptVerifyCaption,
  renderPersonalExpenseSlip,
  renderReceiptArchivedReply,
  renderReceiptIndexCaption,
  renderTripExpenseSlip,
} from "../ui/cards";
import { buildMessageLink, escapeHTML } from "../ui/html";
import {
  personalSlipKeyboard,
  receiptJumpKeyboard,
  receiptVerifyKeyboard,
  tripSlipMirrorKeyboard,
  tripSlipOwnerKeyboard,
} from "../ui/keyboards";

function extractReceiptMedia(msg: TelegramMessage): { fileId: string; kind: ReceiptKind } | null {
  if (msg.photo && msg.photo.length > 0) {
    return { fileId: msg.photo[msg.photo.length - 1].file_id, kind: "PHOTO" };
  }
  if (msg.document) {
    const mime = (msg.document.mime_type || "").toLowerCase();
    if (mime.includes("pdf") || mime.startsWith("image/")) {
      return { fileId: msg.document.file_id, kind: "DOCUMENT" };
    }
  }
  return null;
}

export async function archiveReceiptToVaultAndUpdateSlips(params: {
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
  tx: TxRecord;
  fileId: string;
  kind: ReceiptKind;
  actorUserId: number;
  actorLabel: string;
  existingMirrorReceiptMsgId?: number | null;
}): Promise<{ ok: boolean; receiptTopicMsgId?: number }> {
  const { env, tg, ws, tx, fileId, kind, actorUserId, actorLabel, existingMirrorReceiptMsgId } = params;
  if (!ws.supergroup_id || !ws.topic_receipts) return { ok: false };

  const jumpUrl =
    tx.source_message_id && ws.supergroup_id
      ? buildMessageLink(ws.supergroup_id, tx.source_message_id)
      : null;

  const caption = renderReceiptIndexCaption({
    txId: tx.id,
    amountPaise: tx.amount_paise,
    description: tx.description,
    scope: tx.event_tag || tx.tracker_tag || "Personal",
    payerLabel: tx.payer_label || actorLabel,
  });

  // 1. Archive to Receipts topic FIRST (never delete source before confirming archive!)
  const archived =
    kind === "PHOTO"
      ? await tg.sendPhoto({
          chat_id: ws.supergroup_id,
          message_thread_id: ws.topic_receipts,
          photo: fileId,
          caption,
          reply_markup: jumpUrl ? receiptJumpKeyboard(jumpUrl) : undefined,
          silent: true,
        })
      : await tg.sendDocumentByFileId({
          chat_id: ws.supergroup_id,
          message_thread_id: ws.topic_receipts,
          document: fileId,
          caption,
          reply_markup: jumpUrl ? receiptJumpKeyboard(jumpUrl) : undefined,
          silent: true,
        });

  if (!archived.ok || !archived.result?.message_id) {
    return { ok: false };
  }

  const receiptTopicMsgId = archived.result.message_id;
  const ledger = new LedgerRepo(env.DB);
  await ledger.attachReceipt({
    txId: tx.id,
    fileId,
    kind,
    receiptTopicMsgId,
    mirrorReceiptMsgId: existingMirrorReceiptMsgId ?? null,
  });

  const ownerReceiptUrl = buildMessageLink(ws.supergroup_id, receiptTopicMsgId);

  // 2. Refresh owner's private slip to show [ View Receipt ↗ ]
  if (tx.source_chat_id && tx.source_message_id) {
    if (tx.is_personal === 1) {
      const alreadyPaid = Number(tx.already_paid ?? 0) === 1;
      const personalText = renderPersonalExpenseSlip({
        txId: tx.id,
        amountPaise: tx.amount_paise,
        category: tx.category,
        description: tx.description,
        paymentMethod: tx.payment_method,
        expenseDate: tx.expense_date,
        hasReceipt: true,
        trackerTag: tx.tracker_tag ?? null,
        alreadyPaid,
      });
      const personalMarkup = personalSlipKeyboard(
        tx.id,
        tx.payment_method,
        ownerReceiptUrl,
        tx.tracker_tag ?? null,
        alreadyPaid
      );
      await tg.safeEditMessageText({
        chat_id: tx.source_chat_id,
        message_id: tx.source_message_id,
        text: personalText,
        reply_markup: personalMarkup,
      });
      if (ws.supergroup_id && tx.mirror_message_id) {
        await tg.safeEditMessageText({
          chat_id: ws.supergroup_id,
          message_id: tx.mirror_message_id,
          text: personalText,
          reply_markup: personalMarkup,
        });
      }
      if (tx.tracker_id) {
        await refreshTrackerPinnedDashboard(env, tg, ws, tx.tracker_id);
      }
    } else if (tx.event_id) {
      const splits = await ledger.getTransactionSplits(tx.id);
      const splitAmts = splits.map((s) => s.amount_paise);
      const payerLabel = tx.payer_label || "Owner";

      await tg.safeEditMessageText({
        chat_id: tx.source_chat_id,
        message_id: tx.source_message_id,
        text: renderTripExpenseSlip({
          txId: tx.id,
          amountPaise: tx.amount_paise,
          category: tx.category,
          description: tx.description,
          payerLabel,
          eventTag: tx.event_tag || "#Event",
          paymentSource: tx.payment_source,
          paymentMethod: tx.payment_method,
          splitAmountsPaise: splitAmts,
          hasReceipt: true,
        }),
        reply_markup: tripSlipOwnerKeyboard({
          txId: tx.id,
          payerLabel,
          paymentSource: tx.payment_source,
          paymentMethod: tx.payment_method,
          receiptUrl: ownerReceiptUrl,
        }),
      });

      // 3. Refresh Event Group mirrored slip to show [ View Receipt ] or deep link
      const mirrors = new MirrorsRepo(env.DB);
      const mirror = await mirrors.getByEventId(tx.event_id);
      if (mirror && tx.mirror_message_id) {
        const mirrorReceiptUrl =
          existingMirrorReceiptMsgId && mirror.mirror_chat_id.startsWith("-100")
            ? buildMessageLink(mirror.mirror_chat_id, existingMirrorReceiptMsgId)
            : null;

        await editMirroredCard({
          tg,
          mirror,
          mirrorMessageId: tx.mirror_message_id,
          text: renderTripExpenseSlip({
            txId: tx.id,
            amountPaise: tx.amount_paise,
            category: tx.category,
            description: tx.description,
            payerLabel,
            eventTag: tx.event_tag || "#Event",
            paymentSource: tx.payment_source,
            paymentMethod: tx.payment_method,
            splitAmountsPaise: splitAmts,
            hasReceipt: true,
            forEventGroup: true,
          }),
          replyMarkup: tripSlipMirrorKeyboard({
            txId: tx.id,
            hasReceipt: true,
            mirrorReceiptUrl,
            paymentSource: tx.payment_source,
            paymentMethod: tx.payment_method,
            canRequestEdit: mirror.mode === "COLLAB" && mirror.is_paused !== 1,
          }),
        });
      }
    }
  }

  await logAuditEvent({
    env,
    tg,
    ws,
    action: "RECEIPT_ATTACH",
    actorUserId,
    actorLabel,
    refType: "TX",
    refId: tx.id,
    details: `archived ${kind.toLowerCase()} receipt for ${tx.id}`,
  });

  return { ok: true, receiptTopicMsgId };
}

export async function handleReceiptSubmission(
  msg: TelegramMessage,
  env: Env,
  tg: TelegramClient,
  ws: WorkspaceConfig,
  activeMirror: EventMirrorRecord | null
): Promise<void> {
  if (!msg.reply_to_message || !msg.from) return;

  const media = extractReceiptMedia(msg);
  if (!media) return;

  const replyText = msg.reply_to_message.text || msg.reply_to_message.caption || "";
  const match = replyText.match(/\b(TX-[A-Z0-9]{4,10})\b/i);
  if (!match) return;

  const txId = match[1].toUpperCase();
  const ledger = new LedgerRepo(env.DB);
  const tx = await ledger.getTransaction(txId);
  if (!tx || tx.is_active === 0 || tx.approval_status !== "APPROVED") return;

  const users = new UsersRepo(env.DB);
  const actor = await users.syncUser(msg.from);
  const actorLabel = displayHandle(actor.username, actor.first_name);
  const owner = isOwner(env, msg.from.id);

  // Case A: Event Group Chat reply from a collaborator (requires Collab mode + not paused + Owner Verification M41)
  if (activeMirror && !owner) {
    if (
      activeMirror.is_paused === 1 ||
      activeMirror.mode !== "COLLAB" ||
      tx.event_id !== activeMirror.event_id
    ) {
      return;
    }
    if (!ws.supergroup_id) return;

    const ownerTgId = getOwnerId(env);
    if (!ownerTgId) return;

    const events = new EventsRepo(env.DB);
    const event = await events.getById(activeMirror.event_id);
    if (!event) return;

    const actions = new ActionsRepo(env.DB);
    const token = await actions.stagePendingAction({
      prefix: "ACT",
      actionType: "RECEIPT_VERIFY",
      actorTelegramId: ownerTgId,
      ttlSeconds: RECEIPT_VERIFY_TTL_SECONDS,
      payload: {
        txId: tx.id,
        fileId: media.fileId,
        kind: media.kind,
        submitterUserId: actor.id,
        submitterLabel: actorLabel,
        groupChatId: String(msg.chat.id),
        groupMsgId: msg.message_id,
      },
    });

    const caption = renderPendingReceiptVerifyCaption({
      txId: tx.id,
      amountPaise: tx.amount_paise,
      description: tx.description,
      eventTag: event.tag,
      submitterLabel: actorLabel,
    });

    if (media.kind === "PHOTO") {
      await tg.sendPhoto({
        chat_id: ws.supergroup_id,
        message_thread_id: event.thread_id,
        photo: media.fileId,
        caption,
        reply_markup: receiptVerifyKeyboard(token),
        silent: false, // Sounded verification alert for Owner
      });
    } else {
      await tg.sendDocumentByFileId({
        chat_id: ws.supergroup_id,
        message_thread_id: event.thread_id,
        document: media.fileId,
        caption,
        reply_markup: receiptVerifyKeyboard(token),
        silent: false,
      });
    }

    await tg.sendMessage({
      chat_id: msg.chat.id,
      reply_to_message_id: msg.message_id,
      text: `<i>Receipt for <code>${escapeHTML(tx.id)}</code> sent to the Event Manager for verification.</i>`,
      silent: true,
    });
    return;
  }

  // Case B: Owner submitting receipt directly (Private Vault or Event Group)
  if (!owner) return;

  if (activeMirror && tx.event_id !== activeMirror.event_id) {
    await tg.sendMessage({
      chat_id: msg.chat.id,
      reply_to_message_id: msg.message_id,
      text: `Expense <code>${escapeHTML(tx.id)}</code> does not belong to this Event Group.`,
      silent: true,
    });
    return;
  }

  const existingMirrorMsgId =
    activeMirror && String(msg.chat.id) === activeMirror.mirror_chat_id ? msg.message_id : null;

  const result = await archiveReceiptToVaultAndUpdateSlips({
    env,
    tg,
    ws,
    tx,
    fileId: media.fileId,
    kind: media.kind,
    actorUserId: actor.id,
    actorLabel,
    existingMirrorReceiptMsgId: existingMirrorMsgId,
  });

  if (!result.ok) {
    await tg.sendMessage({
      chat_id: msg.chat.id,
      message_thread_id: msg.message_thread_id,
      text: `<b>Archive Failed</b> · <code>${escapeHTML(tx.id)}</code>\nCould not copy bill to Receipts. Your original file was kept in chat — please retry.`,
      silent: true,
    });
    return;
  }

  // Delete raw photo from private operational thread ONLY after safe archive succeeded
  if (!activeMirror) {
    await tg.deleteMessage(msg.chat.id, msg.message_id);
  }

  await tg.sendMessage({
    chat_id: msg.chat.id,
    message_thread_id: msg.message_thread_id,
    text: renderReceiptArchivedReply(tx.id),
    silent: true,
  });
}
