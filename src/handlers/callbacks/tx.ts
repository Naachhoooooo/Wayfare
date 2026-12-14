import { isValidCategory } from "../../config/categories";
import { CB, UNDO_TTL_SECONDS } from "../../config/constants";
import { ActionsRepo } from "../../db/actions";
import { BalanceRepo } from "../../db/balance";
import { EventsRepo } from "../../db/events";
import { IousRepo } from "../../db/ious";
import { LedgerRepo, TxRecord } from "../../db/ledger";
import { MirrorsRepo } from "../../db/mirrors";
import { TrackersRepo } from "../../db/trackers";
import { formatINR } from "../../domain/money";
import { logAuditEvent } from "../../services/audit";
import {
  checkAndAlertCategoryBudget,
  refreshEventPinnedDashboards,
  refreshPinnedDashboard,
  refreshTrackerPinnedDashboard,
} from "../../services/dashboard";
import { syncPersonalTxTopicMirror } from "../../services/ledger-routing";
import { deleteOrRedactMirroredCard, editMirroredCard, sendToEventGroupWithRecovery } from "../../services/mirror";
import { TelegramClient } from "../../services/telegram";
import { Env } from "../../types/env";
import {
  EventMirrorRecord,
  PaymentMethod,
  PaymentSource,
  UserRecord,
  WorkspaceConfig,
} from "../../types/domain";
import { TelegramCallbackQuery } from "../../types/telegram";
import {
  renderBalanceAddedCard,
  renderCapAppliedCard,
  renderDepositCard,
  renderIouRecordedCard,
  renderKittySwapCard,
  renderPersonalExpenseSlip,
  renderTripExpenseSlip,
} from "../../ui/cards";
import { buildMessageLink, escapeHTML } from "../../ui/html";
import {
  adjustmentOwnerKeyboard,
  balanceAddedKeyboard,
  categoryPickerKeyboard,
  depositOwnerKeyboard,
  iouRecordedKeyboard,
  payerPickerKeyboard,
  personalSlipKeyboard,
  swapOwnerKeyboard,
  tripSlipMirrorKeyboard,
  tripSlipOwnerKeyboard,
  txLedgerPickerKeyboard,
} from "../../ui/keyboards";
import { checkAndPromptExpenseShortfall } from "../expenses";

export async function renderAndSyncTxCard(params: {
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
  tx: TxRecord;
  chatId: string | number;
  messageId: number;
}): Promise<void> {
  const { env, tg, ws, tx, chatId, messageId } = params;
  const ledger = new LedgerRepo(env.DB);
  const ownerReceiptUrl =
    tx.receipt_topic_msg_id && ws.supergroup_id
      ? buildMessageLink(ws.supergroup_id, tx.receipt_topic_msg_id)
      : null;

  if (tx.is_personal === 1) {
    const alreadyPaid = Number(tx.already_paid ?? 0) === 1;
    const personalText = renderPersonalExpenseSlip({
      txId: tx.id,
      amountPaise: tx.amount_paise,
      category: tx.category,
      description: tx.description,
      paymentMethod: tx.payment_method,
      expenseDate: tx.expense_date,
      hasReceipt: Boolean(tx.receipt_file_id),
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
      chat_id: chatId,
      message_id: messageId,
      text: personalText,
      reply_markup: personalMarkup,
    });

    const editedInTopicMirror =
      Boolean(ws.supergroup_id && tx.mirror_message_id) &&
      String(chatId) === ws.supergroup_id &&
      messageId === tx.mirror_message_id;

    if (editedInTopicMirror) {
      if (
        tx.source_chat_id &&
        tx.source_message_id &&
        !(tx.source_chat_id === String(chatId) && tx.source_message_id === messageId)
      ) {
        await tg.safeEditMessageText({
          chat_id: tx.source_chat_id,
          message_id: tx.source_message_id,
          text: personalText,
          reply_markup: personalMarkup,
        });
      }
    } else if (ws.supergroup_id && tx.mirror_message_id) {
      await tg.safeEditMessageText({
        chat_id: ws.supergroup_id,
        message_id: tx.mirror_message_id,
        text: personalText,
        reply_markup: personalMarkup,
      });
    }
    return;
  }

  const splits = await ledger.getTransactionSplits(tx.id);
  const splitAmts = splits.map((s) => s.amount_paise);
  const payerLabel = tx.payer_label || "Owner";
  const isPending = tx.approval_status === "PENDING";

  const ownerText = renderTripExpenseSlip({
    txId: tx.id,
    amountPaise: tx.amount_paise,
    category: tx.category,
    description: tx.description,
    payerLabel,
    eventTag: tx.event_tag || "#Event",
    paymentSource: tx.payment_source,
    paymentMethod: tx.payment_method,
    splitAmountsPaise: splitAmts,
    hasReceipt: Boolean(tx.receipt_file_id),
    pendingSubmitter: isPending ? tx.creator_first_name : undefined,
  });
  const ownerMarkup = tripSlipOwnerKeyboard({
    txId: tx.id,
    payerLabel,
    paymentSource: tx.payment_source,
    paymentMethod: tx.payment_method,
    receiptUrl: ownerReceiptUrl,
    pendingApproval: isPending,
  });

  const mirrors = new MirrorsRepo(env.DB);
  const mirror = tx.event_id ? await mirrors.getByEventId(tx.event_id) : null;
  const mirrorReceiptUrl =
    mirror && tx.mirror_receipt_msg_id && mirror.mirror_chat_id.startsWith("-100")
      ? buildMessageLink(mirror.mirror_chat_id, tx.mirror_receipt_msg_id)
      : null;

  const mirrorText = renderTripExpenseSlip({
    txId: tx.id,
    amountPaise: tx.amount_paise,
    category: tx.category,
    description: tx.description,
    payerLabel,
    eventTag: tx.event_tag || "#Event",
    paymentSource: tx.payment_source,
    paymentMethod: tx.payment_method,
    splitAmountsPaise: splitAmts,
    hasReceipt: Boolean(tx.receipt_file_id),
    forEventGroup: true,
  });
  const mirrorMarkup = tripSlipMirrorKeyboard({
    txId: tx.id,
    hasReceipt: Boolean(tx.receipt_file_id),
    mirrorReceiptUrl,
    paymentSource: tx.payment_source,
    paymentMethod: tx.payment_method,
    canRequestEdit: Boolean(mirror && mirror.mode === "COLLAB" && mirror.is_paused !== 1),
  });

  const editedInEventGroup = Boolean(mirror && String(chatId) === mirror.mirror_chat_id);

  if (editedInEventGroup) {
    // Owner edited slip directly inside Event Group -> update Event Group card & sync private #Event topic slip
    await tg.safeEditMessageText({
      chat_id: chatId,
      message_id: messageId,
      text: mirrorText,
      reply_markup: mirrorMarkup,
    });
    if (tx.source_chat_id && tx.source_message_id) {
      await tg.safeEditMessageText({
        chat_id: tx.source_chat_id,
        message_id: tx.source_message_id,
        text: ownerText,
        reply_markup: ownerMarkup,
      });
    }
    return;
  }

  // Owner edited slip in Vault #Event topic -> update Vault card & sync Event Group mirror if APPROVED
  await tg.safeEditMessageText({
    chat_id: chatId,
    message_id: messageId,
    text: ownerText,
    reply_markup: ownerMarkup,
  });

  if (!isPending && mirror && tx.mirror_message_id) {
    await editMirroredCard({
      tg,
      mirror,
      mirrorMessageId: tx.mirror_message_id,
      text: mirrorText,
      replyMarkup: mirrorMarkup,
    });
  }
}

export async function restoreEntityById(params: {
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
  actor: UserRecord;
  actorLabel: string;
  refId: string;
}): Promise<boolean> {
  const { env, tg, ws, actor, actorLabel, refId } = params;
  const ledger = new LedgerRepo(env.DB);
  const events = new EventsRepo(env.DB);
  const mirrors = new MirrorsRepo(env.DB);

  if (refId.startsWith("TX-")) {
    const tx = await ledger.getTransaction(refId);
    if (!tx || tx.is_active === 1 || tx.approval_status !== "APPROVED") return false;
    await ledger.setTransactionActive(tx.id, tx.event_id, true);

    const ownerReceiptUrl =
      tx.receipt_topic_msg_id && ws.supergroup_id
        ? buildMessageLink(ws.supergroup_id, tx.receipt_topic_msg_id)
        : null;

    if (tx.is_personal === 1 && tx.source_chat_id) {
      const alreadyPaid = Number(tx.already_paid ?? 0) === 1;
      const sent = await tg.sendMessage({
        chat_id: tx.source_chat_id,
        message_thread_id: tx.source_thread_id ?? undefined,
        text: renderPersonalExpenseSlip({
          txId: tx.id,
          amountPaise: tx.amount_paise,
          category: tx.category,
          description: tx.description,
          paymentMethod: tx.payment_method,
          expenseDate: tx.expense_date,
          hasReceipt: Boolean(tx.receipt_file_id),
          trackerTag: tx.tracker_tag ?? null,
          alreadyPaid,
        }),
        reply_markup: personalSlipKeyboard(
          tx.id,
          tx.payment_method,
          ownerReceiptUrl,
          tx.tracker_tag ?? null,
          alreadyPaid
        ),
        silent: true,
      });
      const restoredMsgId = sent.result?.message_id ?? null;
      await ledger.setTransactionMessages(tx.id, restoredMsgId);
      if (tx.tracker_id) {
        const tracker = await new TrackersRepo(env.DB).getById(tx.tracker_id, true);
        if (tracker?.thread_id) {
          await syncPersonalTxTopicMirror({
            env,
            tg,
            ws,
            tx: { ...tx, source_message_id: restoredMsgId ?? tx.source_message_id },
            targetTracker: tracker,
            previousMirrorMessageId: null,
          });
        }
      }
    } else if (tx.event_id && ws.supergroup_id) {
      const evt = await events.getById(tx.event_id, true);
      const splits = await ledger.getTransactionSplits(tx.id);
      const splitAmts = splits.map((s) => s.amount_paise);
      const payerLabel = tx.payer_label || "Owner";

      if (evt) {
        const sent = await tg.sendMessage({
          chat_id: ws.supergroup_id,
          message_thread_id: evt.thread_id,
          text: renderTripExpenseSlip({
            txId: tx.id,
            amountPaise: tx.amount_paise,
            category: tx.category,
            description: tx.description,
            payerLabel,
            eventTag: evt.tag,
            paymentSource: tx.payment_source,
            paymentMethod: tx.payment_method,
            splitAmountsPaise: splitAmts,
            hasReceipt: Boolean(tx.receipt_file_id),
          }),
          reply_markup: tripSlipOwnerKeyboard({
            txId: tx.id,
            payerLabel,
            paymentSource: tx.payment_source,
            paymentMethod: tx.payment_method,
            receiptUrl: ownerReceiptUrl,
          }),
          silent: true,
        });

        let mirrorMsgId: number | null = null;
        const mirror = await mirrors.getByEventId(evt.id);
        if (mirror) {
          const mSent = await sendToEventGroupWithRecovery({
            env,
            tg,
            ws,
            mirror,
            text: renderTripExpenseSlip({
              txId: tx.id,
              amountPaise: tx.amount_paise,
              category: tx.category,
              description: tx.description,
              payerLabel,
              eventTag: evt.tag,
              paymentSource: tx.payment_source,
              paymentMethod: tx.payment_method,
              splitAmountsPaise: splitAmts,
              hasReceipt: Boolean(tx.receipt_file_id),
              forEventGroup: true,
            }),
            replyMarkup: tripSlipMirrorKeyboard({
              txId: tx.id,
              hasReceipt: Boolean(tx.receipt_file_id),
              paymentSource: tx.payment_source,
              paymentMethod: tx.payment_method,
              canRequestEdit: mirror.mode === "COLLAB" && mirror.is_paused !== 1,
            }),
            silent: true,
          });
          mirrorMsgId = mSent.result?.message_id ?? null;
        }
        await ledger.setTransactionMessages(tx.id, sent.result?.message_id ?? null, mirrorMsgId);
      }
    }

    await Promise.all([
      refreshPinnedDashboard(env, tg, ws),
      tx.event_id ? refreshEventPinnedDashboards(env, tg, ws, tx.event_id) : Promise.resolve(),
      tx.tracker_id ? refreshTrackerPinnedDashboard(env, tg, ws, tx.tracker_id) : Promise.resolve(),
    ]);
    await logAuditEvent({
      env,
      tg,
      ws,
      action: "TX_RESTORE",
      actorUserId: actor.id,
      actorLabel,
      refType: "TX",
      refId: tx.id,
      details: `restored ${tx.id} (${formatINR(tx.amount_paise)}, ${tx.description})`,
    });
    return true;
  }

  if (refId.startsWith("DEP-")) {
    const dep = await ledger.getDeposit(refId);
    if (!dep || dep.is_active === 1) return false;
    await ledger.setDepositActive(dep.id, dep.event_id, true);
    const evt = await events.getById(dep.event_id, true);
    const summary = await ledger.getPoolSummary(dep.event_id);
    if (evt && ws.supergroup_id && summary) {
      const card = renderDepositCard({
        depId: dep.id,
        eventTag: dep.event_tag,
        depositorLabel: dep.depositor_label,
        custodianName: summary.custodianName,
        paymentMethod: dep.payment_method,
        amountPaise: dep.amount_paise,
        upiLeft: summary.upiLeft,
        cashLeft: summary.cashLeft,
      });
      const sent = await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: evt.thread_id,
        text: card,
        reply_markup: depositOwnerKeyboard(dep.id, dep.payment_method),
        silent: true,
      });
      const mirror = await mirrors.getByEventId(evt.id);
      let mId: number | null = null;
      if (mirror) {
        const mSent = await sendToEventGroupWithRecovery({ env, tg, ws, mirror, text: card, silent: true });
        mId = mSent.result?.message_id ?? null;
      }
      await ledger.setDepositMessages(dep.id, sent.result?.message_id ?? null, mId);
      await refreshEventPinnedDashboards(env, tg, ws, evt.id);
    }
    await logAuditEvent({
      env,
      tg,
      ws,
      action: "DEPOSIT_RESTORE",
      actorUserId: actor.id,
      actorLabel,
      refType: "DEP",
      refId: dep.id,
      details: `restored ${dep.id} (${formatINR(dep.amount_paise)}, ${dep.event_tag})`,
    });
    return true;
  }

  if (refId.startsWith("SWP-")) {
    const swp = await ledger.getKittySwap(refId);
    if (!swp || swp.is_active === 1) return false;
    await ledger.setKittySwapActive(swp.id, true);
    const evt = await events.getById(swp.event_id, true);
    const summary = await ledger.getPoolSummary(swp.event_id);
    if (evt && ws.supergroup_id && summary) {
      const card = renderKittySwapCard({
        swapId: swp.id,
        eventTag: swp.event_tag,
        fromMethod: swp.from_method,
        toMethod: swp.to_method,
        amountPaise: swp.amount_paise,
        upiLeft: summary.upiLeft,
        cashLeft: summary.cashLeft,
      });
      const sent = await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: evt.thread_id,
        text: card,
        reply_markup: swapOwnerKeyboard(swp.id),
        silent: true,
      });
      const mirror = await mirrors.getByEventId(evt.id);
      let mId: number | null = null;
      if (mirror) {
        const mSent = await sendToEventGroupWithRecovery({ env, tg, ws, mirror, text: card, silent: true });
        mId = mSent.result?.message_id ?? null;
      }
      await ledger.setSwapMessages(swp.id, sent.result?.message_id ?? null, mId);
      await refreshEventPinnedDashboards(env, tg, ws, evt.id);
    }
    await logAuditEvent({
      env,
      tg,
      ws,
      action: "KITTY_SWAP_RESTORE",
      actorUserId: actor.id,
      actorLabel,
      refType: "SWP",
      refId: swp.id,
      details: `restored ${swp.id} (${formatINR(swp.amount_paise)} ${swp.from_method} -> ${swp.to_method})`,
    });
    return true;
  }

  if (refId.startsWith("ADJ-")) {
    const adj = await ledger.getBudgetAdjustment(refId);
    if (!adj || adj.is_active === 1) return false;
    const newCap = await ledger.toggleBudgetAdjustment(adj, true);
    const evt = await events.getById(adj.event_id, true);
    if (evt && ws.supergroup_id) {
      const card = renderCapAppliedCard({
        adjId: adj.id,
        eventTag: adj.event_tag,
        deltaPaise: adj.actual_delta_paise,
        prevCap: Math.max(0, newCap - adj.actual_delta_paise),
        newCap,
      });
      const sent = await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: evt.thread_id,
        text: card,
        reply_markup: adjustmentOwnerKeyboard(adj.id),
        silent: true,
      });
      await ledger.setAdjustmentMessages(adj.id, sent.result?.message_id ?? null);
      await refreshEventPinnedDashboards(env, tg, ws, evt.id);
    }
    await logAuditEvent({
      env,
      tg,
      ws,
      action: "CAP_RESTORE",
      actorUserId: actor.id,
      actorLabel,
      refType: "ADJ",
      refId: adj.id,
      details: `restored budget adjustment ${adj.id} (${adj.event_tag})`,
    });
    return true;
  }

  if (refId.startsWith("IOU-")) {
    const ious = new IousRepo(env.DB);
    const restored = await ious.restoreIou(refId);
    if (!restored) return false;
    if (ws.supergroup_id && ws.topic_personal) {
      await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: ws.topic_personal,
        text: renderIouRecordedCard(restored),
        reply_markup: iouRecordedKeyboard(restored),
        silent: true,
      });
    }
    await refreshPinnedDashboard(env, tg, ws);
    await logAuditEvent({
      env,
      tg,
      ws,
      action: "IOU_RESTORE",
      actorUserId: actor.id,
      actorLabel,
      refType: "IOU",
      refId: restored.id,
      details: `restored ${restored.id} (${formatINR(restored.amount_paise)}, ${restored.person_label})`,
    });
    return true;
  }

  if (refId.startsWith("BAL-")) {
    const balance = new BalanceRepo(env.DB);
    const restored = await balance.restoreCredit(refId);
    if (!restored) return false;
    const { credit, monthly } = restored;
    const overview = await ledger.getOwnerMonthOverview(actor.id, credit.year_month);
    const totalSpent = overview.personalPaise + overview.tripSharePaise;
    const deductedSpent = Math.max(0, totalSpent - overview.alreadyPaidPaise);
    const remainingPaise = monthly.pocket_paise - deductedSpent;

    const targetChatId = credit.source_chat_id ?? ws.supergroup_id;
    const targetThreadId =
      targetChatId && ws.supergroup_id && targetChatId === ws.supergroup_id
        ? (ws.topic_personal ?? undefined)
        : undefined;

    if (targetChatId) {
      const sent = await tg.sendMessage({
        chat_id: targetChatId,
        message_thread_id: targetThreadId,
        text: renderBalanceAddedCard({
          credit,
          pocketPaise: monthly.pocket_paise,
          remainingPaise,
        }),
        reply_markup: balanceAddedKeyboard(credit.id, credit.payment_method),
        silent: true,
      });
      if (sent.ok && sent.result?.message_id) {
        await balance.setMessages(credit.id, targetChatId, sent.result.message_id);
      }
    }

    await refreshPinnedDashboard(env, tg, ws);
    await logAuditEvent({
      env,
      tg,
      ws,
      action: "BAL_RESTORE",
      actorUserId: actor.id,
      actorLabel,
      refType: "BAL",
      refId: credit.id,
      details: `restored ${credit.id} (+${formatINR(credit.amount_paise)}, "${credit.note}")`,
    });
    return true;
  }

  return false;
}

export async function handleTxCallbacks(params: {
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
  const ledger = new LedgerRepo(env.DB);
  const events = new EventsRepo(env.DB);
  const mirrors = new MirrorsRepo(env.DB);
  const actions = new ActionsRepo(env.DB);

  // Split breakdown popup (Allowed in both Owner Vault & Event Group)
  if (data.startsWith(CB.TX_SPLIT)) {
    const txId = data.slice(CB.TX_SPLIT.length);
    const tx = await ledger.getTransaction(txId);
    if (!tx) {
      await tg.answerCallbackQuery(cq.id, "Expense not found.", true);
      return true;
    }
    if (activeMirror && tx.event_id !== activeMirror.event_id) {
      await tg.answerCallbackQuery(cq.id, "Unavailable.", true);
      return true;
    }
    const splits = await ledger.getTransactionSplits(txId);
    if (splits.length === 0) {
      await tg.answerCallbackQuery(cq.id, "No split details.", true);
      return true;
    }
    const total = splits.reduce((acc, s) => acc + s.amount_paise, 0);
    const lines = splits.map((s) => `${s.display_name}: ${formatINR(s.amount_paise)}`);
    await tg.answerCallbackQuery(cq.id, `${lines.join("\n")}\nTotal: ${formatINR(total)}`, true);
    return true;
  }

  // Undo Transaction — Owner can undo any entry; Event Members can undo their own entries
  if (data.startsWith(CB.TX_UNDO)) {
    if (!msg) {
      await tg.answerCallbackQuery(cq.id);
      return true;
    }
    const txId = data.slice(CB.TX_UNDO.length);
    const tx = await ledger.getTransaction(txId);
    if (!tx || tx.is_active === 0) {
      await tg.answerCallbackQuery(cq.id, "Already removed.", true);
      return true;
    }

    if (!ownerActor && activeMirror?.is_paused === 1) {
      await tg.answerCallbackQuery(
        cq.id,
        "Mirror sync is currently paused by the Event Manager.",
        true
      );
      return true;
    }
    const canMemberUndoOwn =
      Boolean(activeMirror && tx.event_id === activeMirror.event_id && tx.created_by_user_id === actor.id);
    if (!ownerActor && !canMemberUndoOwn) {
      await tg.answerCallbackQuery(cq.id, "You can only undo your own entries.", true);
      return true;
    }

    await ledger.setTransactionActive(tx.id, tx.event_id, false);
    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Removed · ${escapeHTML(tx.id)}</i>`);

    if (tx.is_personal === 1) {
      const triggeredInTopicMirror =
        Boolean(ws.supergroup_id && tx.mirror_message_id) &&
        String(msg.chat.id) === ws.supergroup_id &&
        msg.message_id === tx.mirror_message_id;

      if (triggeredInTopicMirror) {
        if (
          tx.source_chat_id &&
          tx.source_message_id &&
          !(tx.source_chat_id === String(msg.chat.id) && tx.source_message_id === msg.message_id)
        ) {
          await tg.deleteOrRedact(
            tx.source_chat_id,
            tx.source_message_id,
            `<i>Removed · ${escapeHTML(tx.id)}</i>`
          );
        }
        await ledger.setMirrorMessageId(tx.id, null);
      } else if (ws.supergroup_id && tx.mirror_message_id) {
        await tg.deleteOrRedact(
          ws.supergroup_id,
          tx.mirror_message_id,
          `<i>Removed · ${escapeHTML(tx.id)}</i>`
        );
        await ledger.setMirrorMessageId(tx.id, null);
      }
    } else if (tx.event_id) {
      const mirror = await mirrors.getByEventId(tx.event_id);
      const triggeredInMirror = Boolean(mirror && String(msg.chat.id) === mirror.mirror_chat_id);

      if (triggeredInMirror) {
        if (tx.source_chat_id && tx.source_message_id) {
          await tg.deleteOrRedact(
            tx.source_chat_id,
            tx.source_message_id,
            `<i>Removed · ${escapeHTML(tx.id)}</i>`
          );
        }
      } else if (mirror && tx.mirror_message_id) {
        await deleteOrRedactMirroredCard({
          tg,
          mirror,
          mirrorMessageId: tx.mirror_message_id,
          fallbackHtml: `<i>Removed · ${escapeHTML(tx.id)}</i>`,
        });
      }
    }

    await tg.answerCallbackQuery(
      cq.id,
      ownerActor ? "Removed (Restore in Audit Log)" : "Removed your entry"
    );
    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        tx.event_id ? refreshEventPinnedDashboards(env, tg, ws, tx.event_id) : Promise.resolve(),
        tx.tracker_id ? refreshTrackerPinnedDashboard(env, tg, ws, tx.tracker_id) : Promise.resolve(),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TX_UNDO",
          actorUserId: actor.id,
          actorLabel,
          refType: "TX",
          refId: tx.id,
          includeRestore: tx.approval_status === "APPROVED",
          details: `removed ${tx.id} (${formatINR(tx.amount_paise)}, ${tx.description}, ${tx.event_tag || tx.tracker_tag || "Personal"})`,
        }),
      ])
    );
    return true;
  }

  // All remaining mutating TX buttons below are strictly OWNER ONLY (allowed from Vault OR Event Group)
  const isTxMutating =
    data.startsWith(CB.TX_CAT_OPEN) ||
    data.startsWith(CB.TX_CAT_SET) ||
    data.startsWith(CB.TX_CAT_BACK) ||
    data.startsWith(CB.TX_METHOD) ||
    data.startsWith(CB.TX_PAID_TOGGLE) ||
    data.startsWith(CB.TX_TRK_OPEN) ||
    data.startsWith(CB.TX_TRK_SET) ||
    data.startsWith(CB.TX_TRK_BACK) ||
    data.startsWith(CB.TX_PAYER_CYC) ||
    data.startsWith(CB.TX_PAYER_SET) ||
    data.startsWith(CB.TX_SOURCE) ||
    data.startsWith(CB.TX_RESTORE) ||
    data.startsWith(CB.TX_APPROVE) ||
    data.startsWith(CB.TX_REJECT);

  if (!isTxMutating) return false;

  // Allow Event Group collaborators to close their own separate Request Edit menu card via Back
  if (!ownerActor && msg && data.startsWith(CB.TX_CAT_BACK)) {
    const txId = data.slice(CB.TX_CAT_BACK.length);
    const tx = await ledger.getTransaction(txId);
    if (
      tx &&
      activeMirror &&
      tx.event_id === activeMirror.event_id &&
      msg.message_id !== tx.mirror_message_id &&
      msg.message_id !== tx.source_message_id
    ) {
      await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Edit request cancelled.</i>`);
      await tg.answerCallbackQuery(cq.id, "Cancelled");
      return true;
    }
  }

  if (!ownerActor || !msg) {
    await tg.answerCallbackQuery(cq.id, "Only the Event Manager can edit expenses.", true);
    return true;
  }

  // Category 3x3 Picker Open
  if (data.startsWith(CB.TX_CAT_OPEN)) {
    const txId = data.slice(CB.TX_CAT_OPEN.length);
    await tg.safeEditReplyMarkup({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      reply_markup: categoryPickerKeyboard(txId),
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Category 3x3 Picker Cancel / Back
  if (data.startsWith(CB.TX_CAT_BACK)) {
    const txId = data.slice(CB.TX_CAT_BACK.length);
    const tx = await ledger.getTransaction(txId);
    if (tx) await renderAndSyncTxCard({ env, tg, ws, tx, chatId: msg.chat.id, messageId: msg.message_id });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Category Set
  if (data.startsWith(CB.TX_CAT_SET)) {
    const rest = data.slice(CB.TX_CAT_SET.length);
    const [txId, cat] = rest.split(":");
    if (!txId || !cat || !isValidCategory(cat)) {
      await tg.answerCallbackQuery(cq.id, "Invalid category.", true);
      return true;
    }
    const before = await ledger.getTransaction(txId);
    await ledger.updateTransactionCategory(txId, cat);
    const tx = await ledger.getTransaction(txId);
    if (tx) {
      await renderAndSyncTxCard({ env, tg, ws, tx, chatId: msg.chat.id, messageId: msg.message_id });
      const undoToken =
        before && before.category !== cat
          ? await actions.stagePendingAction({
              actionType: "AUDIT_UNDO",
              actorTelegramId: actor.telegram_id,
              payload: { kind: "TX_EDIT", txId: tx.id, prevCategory: before.category },
              ttlSeconds: UNDO_TTL_SECONDS,
            })
          : null;
      const tracker = tx.tracker_id
        ? await new TrackersRepo(env.DB).getById(tx.tracker_id, true)
        : null;
      const shouldCheckMonthlyBudget = !tracker || tracker.include_in_monthly === 1;
      ctx.waitUntil(
        Promise.all([
          refreshPinnedDashboard(env, tg, ws),
          tx.event_id ? refreshEventPinnedDashboards(env, tg, ws, tx.event_id) : Promise.resolve(),
          tx.tracker_id ? refreshTrackerPinnedDashboard(env, tg, ws, tx.tracker_id) : Promise.resolve(),
          shouldCheckMonthlyBudget
            ? checkAndAlertCategoryBudget({
                env,
                tg,
                ws,
                ownerUserId: actor.id,
                category: cat,
                expenseDate: tx.expense_date,
              })
            : Promise.resolve(),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "TX_EDIT",
            actorUserId: actor.id,
            actorLabel,
            refType: "TX",
            refId: tx.id,
            details: `changed ${tx.id} category to ${cat}`,
            undoAction: undoToken ? { code: "ACT", ref: undoToken } : undefined,
          }),
        ])
      );
    }
    await tg.answerCallbackQuery(cq.id, `Category: ${cat}`);
    return true;
  }

  // Personal Payment Method Cycle (UPI -> CASH -> CARD -> UPI)
  if (data.startsWith(CB.TX_METHOD)) {
    const txId = data.slice(CB.TX_METHOD.length);
    const before = await ledger.getTransaction(txId);
    const nextMethod = await ledger.togglePersonalPaymentMethod(txId);
    const tx = await ledger.getTransaction(txId);
    if (!nextMethod || !tx) {
      await tg.answerCallbackQuery(cq.id, "Expense not found.", true);
      return true;
    }
    await renderAndSyncTxCard({ env, tg, ws, tx, chatId: msg.chat.id, messageId: msg.message_id });
    const undoToken = before
      ? await actions.stagePendingAction({
          actionType: "AUDIT_UNDO",
          actorTelegramId: actor.telegram_id,
          payload: { kind: "TX_EDIT", txId: tx.id, prevMethod: before.payment_method },
          ttlSeconds: UNDO_TTL_SECONDS,
        })
      : null;
    await tg.answerCallbackQuery(cq.id, `Method: ${nextMethod}`);
    ctx.waitUntil(
      Promise.all([
        tx.tracker_id ? refreshTrackerPinnedDashboard(env, tg, ws, tx.tracker_id) : Promise.resolve(),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TX_EDIT",
          actorUserId: actor.id,
          actorLabel,
          refType: "TX",
          refId: tx.id,
          details: `switched ${tx.id} method to ${nextMethod}`,
          undoAction: undoToken ? { code: "ACT", ref: undoToken } : undefined,
        }),
      ])
    );
    return true;
  }

  // Personal Already-Paid Toggle (Skip balance deduction <-> Deduct balance)
  if (data.startsWith(CB.TX_PAID_TOGGLE)) {
    const txId = data.slice(CB.TX_PAID_TOGGLE.length);
    const before = await ledger.getTransaction(txId);
    const nextPaid = await ledger.togglePersonalAlreadyPaid(txId);
    const tx = await ledger.getTransaction(txId);
    if (nextPaid === null || !tx) {
      await tg.answerCallbackQuery(cq.id, "Personal expense not found.", true);
      return true;
    }
    await renderAndSyncTxCard({ env, tg, ws, tx, chatId: msg.chat.id, messageId: msg.message_id });
    const undoToken = before
      ? await actions.stagePendingAction({
          actionType: "AUDIT_UNDO",
          actorTelegramId: actor.telegram_id,
          payload: {
            kind: "TX_EDIT",
            txId: tx.id,
            prevAlreadyPaid: Number(before.already_paid ?? 0) === 1,
          },
          ttlSeconds: UNDO_TTL_SECONDS,
        })
      : null;
    await tg.answerCallbackQuery(
      cq.id,
      nextPaid ? "Already Paid: ON (skips balance)" : "Already Paid: OFF (deducts balance)"
    );
    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        tx.tracker_id ? refreshTrackerPinnedDashboard(env, tg, ws, tx.tracker_id) : Promise.resolve(),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TX_EDIT",
          actorUserId: actor.id,
          actorLabel,
          refType: "TX",
          refId: tx.id,
          details: `marked ${tx.id} as ${nextPaid ? "Already Paid (skip balance)" : "Deduct from balance"}`,
          undoAction: undoToken ? { code: "ACT", ref: undoToken } : undefined,
        }),
      ])
    );
    return true;
  }

  // Personal Slip Ledger Routing Picker Open
  if (data.startsWith(CB.TX_TRK_OPEN)) {
    const txId = data.slice(CB.TX_TRK_OPEN.length);
    const tx = await ledger.getTransaction(txId);
    if (!tx || tx.is_active === 0 || tx.is_personal !== 1) {
      await tg.answerCallbackQuery(cq.id, "Personal expense not found.", true);
      return true;
    }
    const activeTrackers = await new TrackersRepo(env.DB).listActive();
    if (activeTrackers.length === 0 && !tx.tracker_id) {
      await tg.answerCallbackQuery(cq.id, "No active ledgers yet. Create one in /ledger.", true);
      return true;
    }
    await tg.safeEditReplyMarkup({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      reply_markup: txLedgerPickerKeyboard(tx.id, activeTrackers, tx.tracker_id),
    });
    await tg.answerCallbackQuery(cq.id, "Choose a ledger");
    return true;
  }

  // Personal Slip Ledger Routing Picker Cancel / Back
  if (data.startsWith(CB.TX_TRK_BACK)) {
    const txId = data.slice(CB.TX_TRK_BACK.length);
    const tx = await ledger.getTransaction(txId);
    if (tx) {
      await renderAndSyncTxCard({ env, tg, ws, tx, chatId: msg.chat.id, messageId: msg.message_id });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Personal Slip Ledger Route / Unlink
  if (data.startsWith(CB.TX_TRK_SET)) {
    const rest = data.slice(CB.TX_TRK_SET.length);
    const sep = rest.indexOf(":");
    const txId = sep >= 0 ? rest.slice(0, sep) : "";
    const targetId = sep >= 0 ? Number.parseInt(rest.slice(sep + 1), 10) : Number.NaN;

    const tx = txId ? await ledger.getTransaction(txId) : null;
    if (!tx || tx.is_active === 0 || tx.is_personal !== 1 || !Number.isInteger(targetId) || targetId < 0) {
      await tg.answerCallbackQuery(cq.id, "Expense not found.", true);
      return true;
    }

    const trackersRepo = new TrackersRepo(env.DB);
    const targetTracker = targetId > 0 ? await trackersRepo.getById(targetId) : null;
    if (targetId > 0 && !targetTracker) {
      await tg.answerCallbackQuery(cq.id, "That ledger is archived or unavailable.", true);
      return true;
    }

    const prevTrackerId = tx.tracker_id ?? null;
    const prevMirrorId = tx.mirror_message_id ?? null;
    const nextTrackerId = targetTracker ? targetTracker.id : null;

    if (prevTrackerId === nextTrackerId) {
      await renderAndSyncTxCard({ env, tg, ws, tx, chatId: msg.chat.id, messageId: msg.message_id });
      await tg.answerCallbackQuery(
        cq.id,
        targetTracker ? `Already in ${targetTracker.tag}` : "Already Personal Only"
      );
      return true;
    }

    await ledger.updatePersonalTracker(tx.id, nextTrackerId);
    const updated = await ledger.getTransaction(tx.id);
    if (updated) {
      const triggeredFromMirror =
        Boolean(ws.supergroup_id && prevMirrorId) &&
        String(msg.chat.id) === ws.supergroup_id &&
        msg.message_id === prevMirrorId;

      await syncPersonalTxTopicMirror({
        env,
        tg,
        ws,
        tx: updated,
        targetTracker,
        previousMirrorMessageId: prevMirrorId,
      });

      const ownerReceiptUrl =
        updated.receipt_topic_msg_id && ws.supergroup_id
          ? buildMessageLink(ws.supergroup_id, updated.receipt_topic_msg_id)
          : null;
      const alreadyPaid = Number(updated.already_paid ?? 0) === 1;
      const updatedText = renderPersonalExpenseSlip({
        txId: updated.id,
        amountPaise: updated.amount_paise,
        category: updated.category,
        description: updated.description,
        paymentMethod: updated.payment_method,
        expenseDate: updated.expense_date,
        hasReceipt: Boolean(updated.receipt_file_id),
        trackerTag: updated.tracker_tag ?? null,
        alreadyPaid,
      });
      const updatedMarkup = personalSlipKeyboard(
        updated.id,
        updated.payment_method,
        ownerReceiptUrl,
        updated.tracker_tag ?? null,
        alreadyPaid
      );

      if (triggeredFromMirror) {
        if (updated.source_chat_id && updated.source_message_id) {
          await tg.safeEditMessageText({
            chat_id: updated.source_chat_id,
            message_id: updated.source_message_id,
            text: updatedText,
            reply_markup: updatedMarkup,
          });
        }
      } else {
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          text: updatedText,
          reply_markup: updatedMarkup,
        });
      }

      const undoToken = await actions.stagePendingAction({
        actionType: "AUDIT_UNDO",
        actorTelegramId: actor.telegram_id,
        payload: {
          kind: "TX_ROUTE",
          txId: updated.id,
          prevTrackerId,
        },
        ttlSeconds: UNDO_TTL_SECONDS,
      });

      ctx.waitUntil(
        Promise.all([
          refreshPinnedDashboard(env, tg, ws),
          prevTrackerId ? refreshTrackerPinnedDashboard(env, tg, ws, prevTrackerId) : Promise.resolve(),
          nextTrackerId ? refreshTrackerPinnedDashboard(env, tg, ws, nextTrackerId) : Promise.resolve(),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "TX_ROUTE",
            actorUserId: actor.id,
            actorLabel,
            refType: "TX",
            refId: updated.id,
            details: `routed ${updated.id} (${formatINR(updated.amount_paise)}, ${updated.description}) to ${targetTracker ? targetTracker.tag : "Personal Only"}`,
            undoAction: { code: "ACT", ref: undoToken },
          }),
        ])
      );
    }

    await tg.answerCallbackQuery(
      cq.id,
      targetTracker ? `Routed to ${targetTracker.tag}` : "Moved to Personal Only"
    );
    return true;
  }

  // Trip Payer Cycle (<=5 members cycles directly; >5 opens 2-column picker)
  if (data.startsWith(CB.TX_PAYER_CYC)) {
    const txId = data.slice(CB.TX_PAYER_CYC.length);
    const tx = await ledger.getTransaction(txId);
    if (!tx || !tx.event_id) {
      await tg.answerCallbackQuery(cq.id, "Expense not found.", true);
      return true;
    }
    const members = await events.listActiveParticipants(tx.event_id);
    if (members.length <= 1) {
      await tg.answerCallbackQuery(cq.id, "Add more members with /member add first.", true);
      return true;
    }
    if (members.length > 5) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: payerPickerKeyboard(tx.id, members),
      });
      await tg.answerCallbackQuery(cq.id, "Select payer");
      return true;
    }

    const prevPayerId = tx.paid_by_participant_id;
    const idx = members.findIndex((m) => m.id === tx.paid_by_participant_id);
    const nextMember = members[(idx + 1) % members.length];
    await ledger.updateTripPayer(tx.id, tx.event_id, nextMember.id, tx.approval_status === "APPROVED");
    const updated = await ledger.getTransaction(tx.id);
    if (updated) {
      await renderAndSyncTxCard({ env, tg, ws, tx: updated, chatId: msg.chat.id, messageId: msg.message_id });
    }
    const undoToken =
      prevPayerId && prevPayerId !== nextMember.id
        ? await actions.stagePendingAction({
            actionType: "AUDIT_UNDO",
            actorTelegramId: actor.telegram_id,
            payload: { kind: "TX_EDIT", txId: tx.id, prevPayerParticipantId: prevPayerId },
            ttlSeconds: UNDO_TTL_SECONDS,
          })
        : null;
    await tg.answerCallbackQuery(cq.id, `Paid by: ${nextMember.display_name}`);
    ctx.waitUntil(
      Promise.all([
        refreshEventPinnedDashboards(env, tg, ws, tx.event_id),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TX_EDIT",
          actorUserId: actor.id,
          actorLabel,
          refType: "TX",
          refId: tx.id,
          details: `switched ${tx.id} payer to ${nextMember.display_name}`,
          undoAction: undoToken ? { code: "ACT", ref: undoToken } : undefined,
        }),
      ])
    );
    return true;
  }

  // Trip Payer Picker Select (for >5 members)
  if (data.startsWith(CB.TX_PAYER_SET)) {
    const [txId, pidStr] = data.slice(CB.TX_PAYER_SET.length).split(":");
    const pid = Number.parseInt(pidStr, 10);
    const tx = await ledger.getTransaction(txId);
    if (!tx || !tx.event_id || !Number.isInteger(pid)) {
      await tg.answerCallbackQuery(cq.id, "Invalid payer.", true);
      return true;
    }
    const member = await events.getParticipantById(pid);
    if (!member || member.event_id !== tx.event_id || member.is_active !== 1) {
      await tg.answerCallbackQuery(cq.id, "That member is not active in this event.", true);
      return true;
    }
    const prevPayerId = tx.paid_by_participant_id;
    await ledger.updateTripPayer(tx.id, tx.event_id, pid, tx.approval_status === "APPROVED");
    const updated = await ledger.getTransaction(tx.id);
    if (updated) {
      await renderAndSyncTxCard({ env, tg, ws, tx: updated, chatId: msg.chat.id, messageId: msg.message_id });
      const undoToken =
        prevPayerId && prevPayerId !== pid
          ? await actions.stagePendingAction({
              actionType: "AUDIT_UNDO",
              actorTelegramId: actor.telegram_id,
              payload: { kind: "TX_EDIT", txId: tx.id, prevPayerParticipantId: prevPayerId },
              ttlSeconds: UNDO_TTL_SECONDS,
            })
          : null;
      ctx.waitUntil(
        Promise.all([
          refreshEventPinnedDashboards(env, tg, ws, tx.event_id),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "TX_EDIT",
            actorUserId: actor.id,
            actorLabel,
            refType: "TX",
            refId: tx.id,
            details: `switched ${tx.id} payer to ${updated.payer_label || "Updated"}`,
            undoAction: undoToken ? { code: "ACT", ref: undoToken } : undefined,
          }),
        ])
      );
    }
    await tg.answerCallbackQuery(cq.id, `Paid by: ${updated?.payer_label || "Updated"}`);
    return true;
  }

  // Trip Source Cycle: Out of Pocket -> Kitty (UPI) -> Kitty (Cash) -> Out of Pocket
  if (data.startsWith(CB.TX_SOURCE)) {
    const txId = data.slice(CB.TX_SOURCE.length);
    const tx = await ledger.getTransaction(txId);
    if (!tx || !tx.event_id) {
      await tg.answerCallbackQuery(cq.id, "Expense not found.", true);
      return true;
    }

    const prevSource = tx.payment_source;
    const prevMethod = tx.payment_method;
    let nextSource: PaymentSource;
    let nextMethod: PaymentMethod;
    if (tx.payment_source === "PERSONAL") {
      nextSource = "KITTY";
      nextMethod = "UPI";
    } else if (tx.payment_method === "UPI") {
      nextSource = "KITTY";
      nextMethod = "CASH";
    } else {
      nextSource = "PERSONAL";
      nextMethod = "UPI";
    }

    await ledger.cycleTripSource(tx.id, tx.event_id, nextSource, nextMethod, tx.approval_status === "APPROVED");
    const updated = await ledger.getTransaction(tx.id);
    if (updated) {
      await renderAndSyncTxCard({ env, tg, ws, tx: updated, chatId: msg.chat.id, messageId: msg.message_id });
    }
    const undoToken = await actions.stagePendingAction({
      actionType: "AUDIT_UNDO",
      actorTelegramId: actor.telegram_id,
      payload: { kind: "TX_EDIT", txId: tx.id, prevSource, prevMethod },
      ttlSeconds: UNDO_TTL_SECONDS,
    });
    const label = nextSource === "KITTY" ? `Pool (${nextMethod})` : "Out of Pocket";
    await tg.answerCallbackQuery(cq.id, `Source: ${label}`);

    const eventId = tx.event_id;
    ctx.waitUntil(
      (async () => {
        await Promise.all([
          refreshEventPinnedDashboards(env, tg, ws, eventId),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "TX_EDIT",
            actorUserId: actor.id,
            actorLabel,
            refType: "TX",
            refId: tx.id,
            details: `switched ${tx.id} source to ${label}`,
            undoAction: { code: "ACT", ref: undoToken },
          }),
        ]);
        if (nextSource === "KITTY" && tx.approval_status === "APPROVED") {
          const evt = await events.getById(eventId);
          if (evt) {
            await checkAndPromptExpenseShortfall({
              env,
              tg,
              ws,
              event: evt,
              txId: tx.id,
              txAmountPaise: tx.amount_paise,
              method: nextMethod === "CASH" ? "CASH" : "UPI",
            });
          }
        }
      })()
    );
    return true;
  }

  // Collab Verification: Confirm & Publish (M40 -> M18 + Mirror Full Slip)
  if (data.startsWith(CB.TX_APPROVE)) {
    const txId = data.slice(CB.TX_APPROVE.length);
    const tx = await ledger.getTransaction(txId);
    if (!tx || !tx.event_id) {
      await tg.answerCallbackQuery(cq.id, "Submission not found.", true);
      return true;
    }
    const changed = await ledger.approvePendingTransaction(tx.id, tx.event_id);
    if (!changed) {
      await tg.answerCallbackQuery(cq.id, "Already processed.", true);
      return true;
    }

    const approved = await ledger.getTransaction(tx.id);
    if (approved) {
      await renderAndSyncTxCard({ env, tg, ws, tx: approved, chatId: msg.chat.id, messageId: msg.message_id });
      const evt = await events.getById(tx.event_id);
      ctx.waitUntil(
        (async () => {
          await Promise.all([
            refreshPinnedDashboard(env, tg, ws),
            refreshEventPinnedDashboards(env, tg, ws, tx.event_id!),
          ]);
          await logAuditEvent({
            env,
            tg,
            ws,
            action: "TX_APPROVE",
            actorUserId: actor.id,
            actorLabel,
            refType: "TX",
            refId: approved.id,
            details: `approved ${approved.id} (${formatINR(approved.amount_paise)}, ${approved.description}, ${approved.event_tag})`,
          });
          if (approved.payment_source === "KITTY" && evt) {
            await checkAndPromptExpenseShortfall({
              env,
              tg,
              ws,
              event: evt,
              txId: approved.id,
              txAmountPaise: approved.amount_paise,
              method: approved.payment_method === "CASH" ? "CASH" : "UPI",
            });
          }
        })()
      );
    }
    await tg.answerCallbackQuery(cq.id, "Approved & published");
    return true;
  }

  // Collab Verification: Reject (M40 deleted, Event Group ack edited to Declined)
  if (data.startsWith(CB.TX_REJECT)) {
    const txId = data.slice(CB.TX_REJECT.length);
    const tx = await ledger.getTransaction(txId);
    if (!tx || !tx.event_id) {
      await tg.answerCallbackQuery(cq.id, "Submission not found.", true);
      return true;
    }
    const changed = await ledger.rejectPendingTransaction(tx.id);
    if (!changed) {
      await tg.answerCallbackQuery(cq.id, "Already processed.", true);
      return true;
    }

    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Declined · ${escapeHTML(tx.id)}</i>`);
    const mirror = await mirrors.getByEventId(tx.event_id);
    if (mirror && tx.mirror_message_id) {
      await editMirroredCard({
        tg,
        mirror,
        mirrorMessageId: tx.mirror_message_id,
        text: `<i>Declined · ${escapeHTML(formatINR(tx.amount_paise))} — ${escapeHTML(tx.description)} (submitted by ${escapeHTML(tx.creator_first_name)})</i>`,
      });
    }
    await tg.answerCallbackQuery(cq.id, "Submission declined");
    ctx.waitUntil(
      logAuditEvent({
        env,
        tg,
        ws,
        action: "TX_REJECT",
        actorUserId: actor.id,
        actorLabel,
        refType: "TX",
        refId: tx.id,
        details: `declined ${tx.id} (${formatINR(tx.amount_paise)}, ${tx.description})`,
      })
    );
    return true;
  }

  // Restore from Audit Log card (M43)
  if (data.startsWith(CB.TX_RESTORE)) {
    const txId = data.slice(CB.TX_RESTORE.length);
    const ok = await restoreEntityById({ env, tg, ws, actor, actorLabel, refId: txId });
    if (ok) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `${escapeHTML(msg.text || `Restored ${txId}`)}\n<i>Restored by ${escapeHTML(actorLabel)}</i>`,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Expense restored");
    } else {
      await tg.answerCallbackQuery(cq.id, "Already active or not found.", true);
    }
    return true;
  }

  return false;
}
