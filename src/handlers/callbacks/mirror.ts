import { CB, MIRROR_PAIR_TTL_SECONDS, MIRROR_RECEIPT_DEDUP_SECONDS } from "../../config/constants";
import { ActionsRepo } from "../../db/actions";
import { EventsRepo } from "../../db/events";
import { LedgerRepo } from "../../db/ledger";
import { MirrorsRepo } from "../../db/mirrors";
import { computeMinCashFlow } from "../../domain/mincashflow";
import { formatINR } from "../../domain/money";
import { buildShareableTripReport } from "../../domain/report";
import { logAuditEvent } from "../../services/audit";
import { sendToEventGroupWithRecovery } from "../../services/mirror";
import { TelegramClient } from "../../services/telegram";
import { Env } from "../../types/env";
import { EventMirrorRecord, ReceiptKind, UserRecord, WorkspaceConfig } from "../../types/domain";
import { TelegramCallbackQuery } from "../../types/telegram";
import {
  renderMirrorActiveCard,
  renderMirrorModeNotice,
  renderMirrorPairingCard,
  renderMirrorTestCard,
  renderPoolStatusCard,
  renderTripExpenseSlip,
} from "../../ui/cards";
import { buildMessageLink, escapeHTML } from "../../ui/html";
import {
  mirrorActiveKeyboard,
  mirrorPairingKeyboard,
  poolStatusKeyboard,
  receiptPopupCloseKeyboard,
  tripSlipMirrorKeyboard,
} from "../../ui/keyboards";
import { archiveReceiptToVaultAndUpdateSlips } from "../receipts";

export async function handleMirrorAndReceiptCallbacks(params: {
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
  const { cq, data, env, tg, ctx, ws, actor, actorLabel, ownerActor, activeMirror } = params;
  const msg = cq.message;
  if (!msg) return false;

  const actions = new ActionsRepo(env.DB);
  const events = new EventsRepo(env.DB);
  const mirrors = new MirrorsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);

  // 1. Event Group Smart Receipt Viewer (Anyone in the Event Group can tap!)
  if (data.startsWith(CB.RCPT_SHOW)) {
    const txId = data.slice(CB.RCPT_SHOW.length);
    const tx = await ledger.getTransaction(txId);
    if (!tx || !tx.receipt_file_id || !tx.receipt_kind) {
      await tg.answerCallbackQuery(cq.id, "No receipt attached.", true);
      return true;
    }
    if (activeMirror && tx.event_id !== activeMirror.event_id) {
      await tg.answerCallbackQuery(cq.id, "Unavailable.", true);
      return true;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (tx.last_mirror_rcpt_at && nowSec - tx.last_mirror_rcpt_at < MIRROR_RECEIPT_DEDUP_SECONDS) {
      await tg.answerCallbackQuery(cq.id, "Receipt was just posted below.", true);
      return true;
    }

    const isSupergroupMirror = String(msg.chat.id).startsWith("-100");
    const caption = `<b>Receipt</b> · <code>${escapeHTML(tx.id)}</code>\n${escapeHTML(formatINR(tx.amount_paise))} — ${escapeHTML(tx.description)}`;
    const popupMarkup = isSupergroupMirror ? undefined : receiptPopupCloseKeyboard();

    const sent =
      tx.receipt_kind === "PHOTO"
        ? await tg.sendPhoto({
            chat_id: msg.chat.id,
            photo: tx.receipt_file_id,
            caption,
            reply_to_message_id: msg.message_id,
            reply_markup: popupMarkup,
            silent: true,
          })
        : await tg.sendDocumentByFileId({
            chat_id: msg.chat.id,
            document: tx.receipt_file_id,
            caption,
            reply_to_message_id: msg.message_id,
            reply_markup: popupMarkup,
            silent: true,
          });

    if (!sent.ok || !sent.result?.message_id) {
      await tg.answerCallbackQuery(cq.id, "Could not display receipt right now.", true);
      return true;
    }

    await ledger.recordMirrorReceiptPopup(tx.id, isSupergroupMirror ? sent.result.message_id : null, nowSec);

    // Upgrade Supergroup Event Group slip to a zero-cost permanent deep link!
    if (isSupergroupMirror) {
      const deepUrl = buildMessageLink(msg.chat.id, sent.result.message_id);
      if (deepUrl) {
        const splits = await ledger.getTransactionSplits(tx.id);
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          text: renderTripExpenseSlip({
            txId: tx.id,
            amountPaise: tx.amount_paise,
            category: tx.category,
            description: tx.description,
            payerLabel: tx.payer_label || "Owner",
            eventTag: tx.event_tag || "#Event",
            paymentSource: tx.payment_source,
            paymentMethod: tx.payment_method,
            splitAmountsPaise: splits.map((s) => s.amount_paise),
            hasReceipt: true,
            forEventGroup: true,
          }),
          reply_markup: tripSlipMirrorKeyboard({
            txId: tx.id,
            hasReceipt: true,
            mirrorReceiptUrl: deepUrl,
            paymentSource: tx.payment_source,
            paymentMethod: tx.payment_method,
          }),
        });
      }
    }

    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Close Regular-Group Receipt Pop-up (M42)
  if (data === CB.RCPT_CLOSE) {
    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Receipt closed.</i>`);
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // All routes below are strictly OWNER ONLY
  const isOwnerMirrorAction =
    data.startsWith(CB.MIR_PMODE) ||
    data.startsWith(CB.MIR_MODE) ||
    data.startsWith(CB.MIR_POST) ||
    data.startsWith(CB.MIR_TEST) ||
    data.startsWith(CB.MIR_UNLINK) ||
    data.startsWith(CB.RCPT_APPROVE) ||
    data.startsWith(CB.RCPT_REJECT);

  if (!isOwnerMirrorAction) return false;
  if (!ownerActor) {
    await tg.answerCallbackQuery(cq.id, "Owner only.", true);
    return true;
  }

  // 2. Pre-Link Mode Toggle on M37 (Flips mode in pending_actions + refreshes 120s TTL, keeps Select Group URL valid!)
  if (data.startsWith(CB.MIR_PMODE)) {
    const token = data.slice(CB.MIR_PMODE.length);
    const updated = await actions.togglePendingMirrorMode(token, cq.from.id, MIRROR_PAIR_TTL_SECONDS);
    if (!updated) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `<i>Pairing link expired. Run /mirror again to create a new link.</i>`,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Pairing expired", true);
      return true;
    }

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderMirrorPairingCard({ eventTag: updated.eventTag, token, mode: updated.mode }),
      reply_markup: mirrorPairingKeyboard({ token, mode: updated.mode, botUsername: ws.bot_username }),
    });
    await tg.answerCallbackQuery(cq.id, `Mode: ${updated.mode === "COLLAB" ? "Collab" : "Read-Only"}`);
    return true;
  }

  // 3. Post-Link Live Mode Toggle on M37B (Atomic UPDATE ... RETURNING + anti-spam Event Group notice)
  if (data.startsWith(CB.MIR_MODE)) {
    const eventId = Number.parseInt(data.slice(CB.MIR_MODE.length), 10);
    const prevMirror = await mirrors.getByEventId(eventId);
    const updated = await mirrors.toggleModeAtomic(eventId);
    const evt = await events.getById(eventId);

    if (!updated || !evt) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `<i>Event Group is no longer connected.</i>`,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Disconnected", true);
      return true;
    }

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderMirrorActiveCard(evt.tag, updated),
      reply_markup: mirrorActiveKeyboard(eventId, updated.mode),
    });

    const modeLabel = updated.mode === "COLLAB" ? "Collab" : "Read-Only";
    await tg.answerCallbackQuery(cq.id, `Switched to ${modeLabel}`);

    ctx.waitUntil(
      (async () => {
        // Anti-spam: delete previous mode-switch notice if toggled again within 2 minutes
        if (prevMirror?.last_notice_msg_id && prevMirror.last_notice_at) {
          const prevMs = Date.parse(prevMirror.last_notice_at.replace(" ", "T") + "Z");
          if (Number.isFinite(prevMs) && Date.now() - prevMs < 120_000) {
            await tg.deleteMessage(updated.mirror_chat_id, prevMirror.last_notice_msg_id);
          }
        }
        const noticeRes = await sendToEventGroupWithRecovery({
          env,
          tg,
          ws,
          mirror: updated,
          text: renderMirrorModeNotice(evt.tag, updated.mode),
          silent: true,
        });
        if (noticeRes.ok && noticeRes.result?.message_id) {
          await mirrors.setLastNotice(eventId, noticeRes.result.message_id);
        }
        await logAuditEvent({
          env,
          tg,
          ws,
          action: "MIRROR_MODE",
          actorUserId: actor.id,
          actorLabel,
          refType: "EVENT",
          refId: String(eventId),
          details: `switched ${evt.tag} Event Group to ${updated.mode}`,
        });
      })()
    );
    return true;
  }

  // 4. Post Live Summary into Event Group
  if (data.startsWith(CB.MIR_POST)) {
    const eventId = Number.parseInt(data.slice(CB.MIR_POST.length), 10);
    const mirror = await mirrors.getByEventId(eventId);
    const summary = await ledger.getPoolSummary(eventId);
    if (!mirror || !summary) {
      await tg.answerCallbackQuery(cq.id, "Mirror unavailable.", true);
      return true;
    }
    await sendToEventGroupWithRecovery({
      env,
      tg,
      ws,
      mirror,
      text: renderPoolStatusCard(summary),
      replyMarkup: poolStatusKeyboard(eventId, false),
      silent: true,
    });
    await tg.answerCallbackQuery(cq.id, "Posted live summary to Event Group");
    return true;
  }

  // 4B. Test Live Connection to Linked Event Group
  if (data.startsWith(CB.MIR_TEST)) {
    const eventId = Number.parseInt(data.slice(CB.MIR_TEST.length), 10);
    const [mirror, evt] = await Promise.all([mirrors.getByEventId(eventId), events.getById(eventId)]);
    if (!mirror || !evt) {
      await tg.answerCallbackQuery(cq.id, "Event Group is not connected.", true);
      return true;
    }

    const res = await sendToEventGroupWithRecovery({
      env,
      tg,
      ws,
      mirror,
      text: renderMirrorTestCard(evt.tag, mirror),
      silent: true,
    });

    await tg.answerCallbackQuery(
      cq.id,
      res.ok
        ? "Connection test sent to Event Group"
        : "Connection test failed — check bot permissions in the Event Group.",
      !res.ok
    );
    return true;
  }

  // 5. Unlink & Leave Event Group (Posts frozen final report, then calls leaveChat)
  if (data.startsWith(CB.MIR_UNLINK)) {
    const eventId = Number.parseInt(data.slice(CB.MIR_UNLINK.length), 10);
    const unlinked = await mirrors.unlinkByEventId(eventId);
    const evt = await events.getById(eventId, true);
    if (!unlinked || !evt) {
      await tg.answerCallbackQuery(cq.id, "Already disconnected.", true);
      return true;
    }

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: `<b>Event Group Disconnected</b> · <code>${escapeHTML(evt.tag)}</code>\nUnlinked from <code>${escapeHTML(unlinked.mirror_title)}</code> and left the group.`,
      reply_markup: { inline_keyboard: [] },
    });
    await tg.answerCallbackQuery(cq.id, "Unlinked & left group");

    ctx.waitUntil(
      (async () => {
        const summary = await ledger.getPoolSummary(eventId);
        if (summary) {
          const [{ members }, categories] = await Promise.all([
            ledger.calculateEventNetBalances(eventId),
            ledger.getEventCategoryBreakdown(eventId),
          ]);
          const { transfers, parityDeltaPaise, parityAllowed } = computeMinCashFlow(members);
          const pseudoRecords = transfers.map((t, i) => ({
            id: `FINAL-${i + 1}`,
            event_id: eventId,
            event_tag: summary.tag,
            from_participant_id: t.fromParticipantId,
            from_label: t.fromLabel,
            to_participant_id: t.toParticipantId,
            to_label: t.toLabel,
            amount_paise: t.amountPaise,
            status: "OPEN" as const,
            ledger_version: summary.ledgerVersion,
            is_muted: 0,
            settled_at: null,
            created_at: "",
          }));
          const report = buildShareableTripReport({
            summary,
            categories,
            members,
            transfers: pseudoRecords,
            parityDeltaPaise,
            parityAllowed,
          });
          await tg.sendMessage({
            chat_id: unlinked.mirror_chat_id,
            text: `<b>${escapeHTML(evt.tag)}</b> · Mirror Disconnected\n<pre>${escapeHTML(report)}</pre>`,
            silent: true,
          });
        }
        await tg.leaveChat(unlinked.mirror_chat_id);
        await logAuditEvent({
          env,
          tg,
          ws,
          action: "MIRROR_UNLINK",
          actorUserId: actor.id,
          actorLabel,
          refType: "EVENT",
          refId: String(eventId),
          details: `unlinked & left "${unlinked.mirror_title}" for ${evt.tag}`,
        });
      })()
    );
    return true;
  }

  // 6. Collab Receipt Verification: Approve & Archive (M41)
  if (data.startsWith(CB.RCPT_APPROVE)) {
    const token = data.slice(CB.RCPT_APPROVE.length);
    const pending = await actions.consumePendingAction(token, cq.from.id);
    if (!pending || pending.action_type !== "RECEIPT_VERIFY") {
      await tg.answerCallbackQuery(cq.id, "Verification expired or already handled.", true);
      return true;
    }
    const payload = JSON.parse(pending.payload_json) as {
      txId: string;
      fileId: string;
      kind: ReceiptKind;
      submitterUserId: number;
      submitterLabel: string;
      groupChatId: string;
      groupMsgId: number;
    };
    const tx = await ledger.getTransaction(payload.txId);
    if (!tx) {
      await tg.answerCallbackQuery(cq.id, "Transaction not found.", true);
      return true;
    }

    const res = await archiveReceiptToVaultAndUpdateSlips({
      env,
      tg,
      ws,
      tx,
      fileId: payload.fileId,
      kind: payload.kind,
      actorUserId: payload.submitterUserId,
      actorLabel: payload.submitterLabel,
      existingMirrorReceiptMsgId: payload.groupChatId.startsWith("-100") ? payload.groupMsgId : null,
    });

    if (!res.ok) {
      await tg.answerCallbackQuery(cq.id, "Failed to archive receipt.", true);
      return true;
    }

    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Receipt archived for ${escapeHTML(tx.id)}.</i>`);
    await tg.answerCallbackQuery(cq.id, "Receipt approved & archived");
    return true;
  }

  // 7. Collab Receipt Verification: Reject (M41)
  if (data.startsWith(CB.RCPT_REJECT)) {
    const token = data.slice(CB.RCPT_REJECT.length);
    const pending = await actions.consumePendingAction(token, cq.from.id);
    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Receipt submission declined.</i>`);
    if (pending) {
      const payload = JSON.parse(pending.payload_json) as { txId: string; groupChatId: string; groupMsgId: number };
      ctx.waitUntil(
        tg.sendMessage({
          chat_id: payload.groupChatId,
          reply_to_message_id: payload.groupMsgId,
          text: `<i>Receipt for <code>${escapeHTML(payload.txId)}</code> was declined by the Event Manager.</i>`,
          silent: true,
        })
      );
    }
    await tg.answerCallbackQuery(cq.id, "Receipt declined");
    return true;
  }

  return false;
}
