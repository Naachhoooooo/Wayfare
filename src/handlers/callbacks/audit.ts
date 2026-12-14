// Universal #Audit Log Undo Callback Handler
// Reverts eligible mutations directly from #Audit Log entries without deleting the Audit Log message itself.
// Edits the Audit Log entry in place to append "Undone by @actor" and swaps to a Restore button where supported.

import { CB } from "../../config/constants";
import { ActionsRepo } from "../../db/actions";
import { BalanceRepo } from "../../db/balance";
import { BudgetsRepo } from "../../db/budgets";
import { EventsRepo } from "../../db/events";
import { IousRepo } from "../../db/ious";
import { LedgerRepo } from "../../db/ledger";
import { MirrorsRepo } from "../../db/mirrors";
import { SettlementsRepo } from "../../db/settlements";
import { TrackersRepo } from "../../db/trackers";
import {
  refreshEventPinnedDashboards,
  refreshPinnedDashboard,
  refreshTrackerPinnedDashboard,
} from "../../services/dashboard";
import { syncPersonalTxTopicMirror } from "../../services/ledger-routing";
import {
  deleteOrRedactMirroredCard,
  sendToEventGroupWithRecovery,
} from "../../services/mirror";
import { TelegramClient } from "../../services/telegram";
import {
  Category,
  IouRepaymentSnapshot,
  MirrorMode,
  PaymentMethod,
  PaymentSource,
  UserRecord,
  WorkspaceConfig,
} from "../../types/domain";
import { Env } from "../../types/env";
import { InlineKeyboardMarkup, TelegramCallbackQuery } from "../../types/telegram";
import { renderMirrorModeNotice, renderMirrorPauseNotice } from "../../ui/cards";
import { escapeHTML } from "../../ui/html";
import { auditRestoreKeyboard, AuditUndoCode } from "../../ui/keyboards";
import { renderAndSyncTxCard } from "./tx";

async function markAuditMessageUndone(params: {
  tg: TelegramClient;
  chatId: number | string;
  messageId: number;
  existingText?: string;
  actorLabel: string;
  replyMarkup?: InlineKeyboardMarkup;
}): Promise<void> {
  const { tg, chatId, messageId, existingText, actorLabel, replyMarkup } = params;
  const base = existingText ? escapeHTML(existingText) : "<b>Audit Entry</b>";
  await tg.safeEditMessageText({
    chat_id: chatId,
    message_id: messageId,
    text: `${base}\n<i>Undone by ${escapeHTML(actorLabel)}</i>`,
    reply_markup: replyMarkup ?? { inline_keyboard: [] },
  });
}

export async function handleAuditCallbacks(params: {
  cq: TelegramCallbackQuery;
  data: string;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  actor: UserRecord;
  actorLabel: string;
  ownerActor: boolean;
}): Promise<boolean> {
  const { cq, data, env, tg, ctx, ws, actor, actorLabel, ownerActor } = params;
  if (!data.startsWith(CB.AUD_UNDO)) return false;

  if (!ownerActor) {
    await tg.answerCallbackQuery(cq.id, "Owner only.", true);
    return true;
  }

  const msg = cq.message;
  if (!msg) {
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  const raw = data.slice(CB.AUD_UNDO.length);
  const sep = raw.indexOf(":");
  if (sep <= 0) {
    await tg.answerCallbackQuery(cq.id, "Invalid undo reference.", true);
    return true;
  }

  const code = raw.slice(0, sep) as AuditUndoCode;
  const ref = raw.slice(sep + 1);

  const ledger = new LedgerRepo(env.DB);
  const balance = new BalanceRepo(env.DB);
  const budgets = new BudgetsRepo(env.DB);
  const ious = new IousRepo(env.DB);
  const events = new EventsRepo(env.DB);
  const mirrors = new MirrorsRepo(env.DB);
  const settlements = new SettlementsRepo(env.DB);
  const trackers = new TrackersRepo(env.DB);
  const actions = new ActionsRepo(env.DB);

  // 1. Undo Transaction Creation -> Soft-void tx, remove original & mirrored slips, swap to Restore
  if (code === "TX") {
    const tx = await ledger.getTransaction(ref);
    if (!tx || tx.is_active === 0) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: tx ? auditRestoreKeyboard("TX", tx.id) : { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Already undone.");
      return true;
    }

    await ledger.setTransactionActive(tx.id, tx.event_id, false);

    if (tx.source_chat_id && tx.source_message_id) {
      await tg
        .deleteOrRedact(tx.source_chat_id, tx.source_message_id, `<i>Removed · ${escapeHTML(tx.id)}</i>`)
        .catch(() => undefined);
    }

    if (tx.is_personal === 1 && ws.supergroup_id && tx.mirror_message_id) {
      await tg
        .deleteOrRedact(ws.supergroup_id, tx.mirror_message_id, `<i>Removed · ${escapeHTML(tx.id)}</i>`)
        .catch(() => undefined);
      await ledger.setMirrorMessageId(tx.id, null);
    } else if (tx.event_id && tx.mirror_message_id) {
      const mirror = await mirrors.getByEventId(tx.event_id);
      if (mirror) {
        await deleteOrRedactMirroredCard({
          tg,
          mirror,
          mirrorMessageId: tx.mirror_message_id,
          fallbackHtml: `<i>Removed · ${escapeHTML(tx.id)}</i>`,
        }).catch(() => undefined);
      }
    }

    await markAuditMessageUndone({
      tg,
      chatId: msg.chat.id,
      messageId: msg.message_id,
      existingText: msg.text,
      actorLabel,
      replyMarkup: tx.approval_status === "APPROVED" ? auditRestoreKeyboard("TX", tx.id) : undefined,
    });

    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        tx.event_id ? refreshEventPinnedDashboards(env, tg, ws, tx.event_id) : Promise.resolve(),
        tx.tracker_id ? refreshTrackerPinnedDashboard(env, tg, ws, tx.tracker_id) : Promise.resolve(),
      ])
    );

    await tg.answerCallbackQuery(cq.id, `Undone ${tx.id}`);
    return true;
  }

  // 2. Undo Balance Credit -> Void credit, subtract from monthly pocket, swap to Restore
  if (code === "BAL") {
    const voided = await balance.voidCredit(ref);
    if (!voided) {
      const existing = await balance.getById(ref);
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup:
          existing && existing.is_active === 0
            ? auditRestoreKeyboard("BAL", existing.id)
            : { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, existing ? "Already undone." : "Record unavailable.");
      return true;
    }

    const { credit } = voided;
    if (credit.source_chat_id && credit.source_message_id) {
      await tg
        .deleteOrRedact(
          credit.source_chat_id,
          credit.source_message_id,
          `<i>Removed · ${escapeHTML(credit.id)}</i>`
        )
        .catch(() => undefined);
    }

    await markAuditMessageUndone({
      tg,
      chatId: msg.chat.id,
      messageId: msg.message_id,
      existingText: msg.text,
      actorLabel,
      replyMarkup: auditRestoreKeyboard("BAL", credit.id),
    });

    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
    await tg.answerCallbackQuery(cq.id, `Undone ${credit.id}`);
    return true;
  }

  // 3. Undo IOU Creation -> Void IOU, remove card if tracked, swap to Restore
  if (code === "IOU") {
    const voided = await ious.voidIou(ref);
    if (!voided) {
      const existing = await ious.getById(ref);
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup:
          existing && existing.status === "VOID"
            ? auditRestoreKeyboard("IOU", existing.id)
            : { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(
        cq.id,
        existing?.status === "SETTLED"
          ? "IOU already settled."
          : existing
            ? "Already undone."
            : "Record unavailable."
      );
      return true;
    }

    if (voided.source_chat_id && voided.source_message_id) {
      await tg
        .deleteOrRedact(
          voided.source_chat_id,
          voided.source_message_id,
          `<i>Removed · ${escapeHTML(voided.id)}</i>`
        )
        .catch(() => undefined);
    }

    await markAuditMessageUndone({
      tg,
      chatId: msg.chat.id,
      messageId: msg.message_id,
      existingText: msg.text,
      actorLabel,
      replyMarkup: auditRestoreKeyboard("IOU", voided.id),
    });

    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
    await tg.answerCallbackQuery(cq.id, `Undone ${voided.id}`);
    return true;
  }

  // 4. Undo Single-IOU Repayment -> Reopen settled IOU
  if (code === "IR") {
    const reopened = await ious.undoSettled(ref);
    if (!reopened) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "IOU is already open.");
      return true;
    }

    await markAuditMessageUndone({
      tg,
      chatId: msg.chat.id,
      messageId: msg.message_id,
      existingText: msg.text,
      actorLabel,
    });

    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
    await tg.answerCallbackQuery(cq.id, `Reopened ${reopened.id}`);
    return true;
  }

  // 5. Undo Event Pool Deposit -> Soft-void deposit, remove cards, swap to Restore
  if (code === "DEP") {
    const dep = await ledger.getDeposit(ref);
    if (!dep || dep.is_active === 0) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: dep ? auditRestoreKeyboard("DEP", dep.id) : { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Already undone.");
      return true;
    }

    await ledger.setDepositActive(dep.id, dep.event_id, false);
    if (ws.supergroup_id && dep.source_message_id) {
      await tg
        .deleteOrRedact(ws.supergroup_id, dep.source_message_id, `<i>Removed · ${escapeHTML(dep.id)}</i>`)
        .catch(() => undefined);
    }
    const mirror = await mirrors.getByEventId(dep.event_id);
    if (mirror && dep.mirror_message_id) {
      await deleteOrRedactMirroredCard({
        tg,
        mirror,
        mirrorMessageId: dep.mirror_message_id,
        fallbackHtml: `<i>Removed · ${escapeHTML(dep.id)}</i>`,
      }).catch(() => undefined);
    }

    await markAuditMessageUndone({
      tg,
      chatId: msg.chat.id,
      messageId: msg.message_id,
      existingText: msg.text,
      actorLabel,
      replyMarkup: auditRestoreKeyboard("DEP", dep.id),
    });

    ctx.waitUntil(refreshEventPinnedDashboards(env, tg, ws, dep.event_id));
    await tg.answerCallbackQuery(cq.id, `Undone ${dep.id}`);
    return true;
  }

  // 6. Undo Pool Swap -> Soft-void swap, remove cards, swap to Restore
  if (code === "SWP") {
    const swp = await ledger.getKittySwap(ref);
    if (!swp || swp.is_active === 0) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: swp ? auditRestoreKeyboard("SWP", swp.id) : { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Already undone.");
      return true;
    }

    await ledger.setKittySwapActive(swp.id, false);
    if (ws.supergroup_id && swp.source_message_id) {
      await tg
        .deleteOrRedact(ws.supergroup_id, swp.source_message_id, `<i>Removed · ${escapeHTML(swp.id)}</i>`)
        .catch(() => undefined);
    }
    const mirror = await mirrors.getByEventId(swp.event_id);
    if (mirror && swp.mirror_message_id) {
      await deleteOrRedactMirroredCard({
        tg,
        mirror,
        mirrorMessageId: swp.mirror_message_id,
        fallbackHtml: `<i>Removed · ${escapeHTML(swp.id)}</i>`,
      }).catch(() => undefined);
    }

    await markAuditMessageUndone({
      tg,
      chatId: msg.chat.id,
      messageId: msg.message_id,
      existingText: msg.text,
      actorLabel,
      replyMarkup: auditRestoreKeyboard("SWP", swp.id),
    });

    ctx.waitUntil(refreshEventPinnedDashboards(env, tg, ws, swp.event_id));
    await tg.answerCallbackQuery(cq.id, `Undone ${swp.id}`);
    return true;
  }

  // 7. Undo Event Budget Adjustment -> Revert delta, remove cards, swap to Restore
  if (code === "ADJ") {
    const adj = await ledger.getBudgetAdjustment(ref);
    if (!adj || adj.is_active === 0) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: adj ? auditRestoreKeyboard("ADJ", adj.id) : { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Already undone.");
      return true;
    }

    await ledger.toggleBudgetAdjustment(adj, false);
    if (ws.supergroup_id && adj.source_message_id) {
      await tg
        .deleteOrRedact(ws.supergroup_id, adj.source_message_id, `<i>Reverted · ${escapeHTML(adj.id)}</i>`)
        .catch(() => undefined);
    }
    const mirror = await mirrors.getByEventId(adj.event_id);
    if (mirror && adj.mirror_message_id) {
      await deleteOrRedactMirroredCard({
        tg,
        mirror,
        mirrorMessageId: adj.mirror_message_id,
        fallbackHtml: `<i>Reverted · ${escapeHTML(adj.id)}</i>`,
      }).catch(() => undefined);
    }

    await markAuditMessageUndone({
      tg,
      chatId: msg.chat.id,
      messageId: msg.message_id,
      existingText: msg.text,
      actorLabel,
      replyMarkup: auditRestoreKeyboard("ADJ", adj.id),
    });

    ctx.waitUntil(refreshEventPinnedDashboards(env, tg, ws, adj.event_id));
    await tg.answerCallbackQuery(cq.id, `Reverted ${adj.id}`);
    return true;
  }

  // 8. Undo Settlement Paid -> Reopen settlement
  if (code === "SET") {
    const s = await settlements.getById(ref);
    if (!s || s.status !== "SETTLED") {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Settlement is already open.");
      return true;
    }
    const currentVer = await ledger.getEventLedgerVersion(s.event_id);
    await settlements.undoPaid(s.id, currentVer);

    await markAuditMessageUndone({
      tg,
      chatId: msg.chat.id,
      messageId: msg.message_id,
      existingText: msg.text,
      actorLabel,
    });

    ctx.waitUntil(refreshEventPinnedDashboards(env, tg, ws, s.event_id));
    await tg.answerCallbackQuery(cq.id, `Reopened ${s.id}`);
    return true;
  }

  // 9. Undo Ledger Create -> Archive ledger
  if (code === "TKC") {
    const trackerId = Number.parseInt(ref, 10);
    const tracker = Number.isInteger(trackerId) ? await trackers.getById(trackerId) : null;
    if (!tracker) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Ledger already archived or removed.");
      return true;
    }
    await trackers.setStatus(tracker.id, "ARCHIVED");
    await markAuditMessageUndone({
      tg,
      chatId: msg.chat.id,
      messageId: msg.message_id,
      existingText: msg.text,
      actorLabel,
    });
    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
    await tg.answerCallbackQuery(cq.id, `Archived ${tracker.tag}`);
    return true;
  }

  // 10. Undo Ledger Archive -> Restore ledger
  if (code === "TKA") {
    const trackerId = Number.parseInt(ref, 10);
    const tracker = Number.isInteger(trackerId) ? await trackers.getById(trackerId, true) : null;
    if (!tracker || tracker.status === "ACTIVE") {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Ledger is already active.");
      return true;
    }
    await trackers.setStatus(tracker.id, "ACTIVE");
    await markAuditMessageUndone({
      tg,
      chatId: msg.chat.id,
      messageId: msg.message_id,
      existingText: msg.text,
      actorLabel,
    });
    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        tracker.thread_id
          ? refreshTrackerPinnedDashboard(env, tg, ws, tracker.id)
          : Promise.resolve(),
      ])
    );
    await tg.answerCallbackQuery(cq.id, `Restored ${tracker.tag}`);
    return true;
  }

  // 11. Tokenized Snapshot Undo (UNDO_BUDGET, UNDO_IOU_REPAY, AUDIT_UNDO)
  if (code === "ACT") {
    const pending = await actions.consumePendingAction(ref, cq.from.id);
    if (!pending) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Undo window expired or already undone.", true);
      return true;
    }

    const payload = JSON.parse(pending.payload_json) as Record<string, any>;

    if (pending.action_type === "UNDO_BUDGET") {
      if (payload.kind === "MONTHLY") {
        await budgets.restoreMonthlyBudget(
          payload.yearMonth,
          payload.prevPocketPaise,
          payload.prevSpendCapPaise
        );
      } else if (payload.kind === "CATEGORY") {
        if (payload.prevCapPaise !== null && payload.prevCapPaise > 0) {
          await budgets.setCategoryCap(payload.yearMonth, payload.category as Category, payload.prevCapPaise);
        } else {
          await budgets.deleteCategoryCap(payload.yearMonth, payload.category as Category);
        }
      }
      await markAuditMessageUndone({
        tg,
        chatId: msg.chat.id,
        messageId: msg.message_id,
        existingText: msg.text,
        actorLabel,
      });
      ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
      await tg.answerCallbackQuery(cq.id, "Budget change undone");
      return true;
    }

    if (pending.action_type === "UNDO_IOU_REPAY") {
      const snapshots = (payload.snapshots ?? []) as IouRepaymentSnapshot[];
      await ious.restoreRepaymentSnapshots(snapshots);
      await markAuditMessageUndone({
        tg,
        chatId: msg.chat.id,
        messageId: msg.message_id,
        existingText: msg.text,
        actorLabel,
      });
      ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
      await tg.answerCallbackQuery(cq.id, "Repayment undone");
      return true;
    }

    if (pending.action_type === "AUDIT_UNDO") {
      const kind = String(payload.kind || "");

      if (kind === "TX_EDIT") {
        const txId = String(payload.txId || "");
        const patch: {
          amountPaise?: number;
          description?: string;
          category?: Category;
          paymentMethod?: PaymentMethod;
          paymentSource?: PaymentSource;
          paidByParticipantId?: number | null;
          alreadyPaid?: boolean;
        } = {};
        if (payload.prevAmountPaise !== undefined) patch.amountPaise = payload.prevAmountPaise;
        if (payload.prevDescription !== undefined) patch.description = payload.prevDescription;
        if (payload.prevCategory !== undefined) patch.category = payload.prevCategory as Category;
        if (payload.prevMethod !== undefined) patch.paymentMethod = payload.prevMethod as PaymentMethod;
        if (payload.prevSource !== undefined) patch.paymentSource = payload.prevSource as PaymentSource;
        if (payload.prevPayerParticipantId !== undefined) {
          patch.paidByParticipantId = payload.prevPayerParticipantId;
        }
        if (payload.prevAlreadyPaid !== undefined) patch.alreadyPaid = Boolean(payload.prevAlreadyPaid);

        const updated = await ledger.updateTransactionFields(txId, patch);
        if (updated && updated.source_chat_id && updated.source_message_id) {
          await renderAndSyncTxCard({
            env,
            tg,
            ws,
            tx: updated,
            chatId: updated.source_chat_id,
            messageId: updated.source_message_id,
          }).catch(() => undefined);
        }
        ctx.waitUntil(
          Promise.all([
            refreshPinnedDashboard(env, tg, ws),
            updated?.event_id
              ? refreshEventPinnedDashboards(env, tg, ws, updated.event_id)
              : Promise.resolve(),
            updated?.tracker_id
              ? refreshTrackerPinnedDashboard(env, tg, ws, updated.tracker_id)
              : Promise.resolve(),
          ])
        );
      } else if (kind === "TX_ROUTE") {
        const txId = String(payload.txId || "");
        const prevTrackerId =
          payload.prevTrackerId !== undefined && payload.prevTrackerId !== null
            ? Number(payload.prevTrackerId)
            : null;
        const current = await ledger.getTransaction(txId);
        if (current) {
          const currentTrackerId = current.tracker_id ?? null;
          const prevMirrorId = current.mirror_message_id ?? null;
          await ledger.updatePersonalTracker(txId, prevTrackerId);
          const updated = await ledger.getTransaction(txId);
          const targetTracker = prevTrackerId ? await trackers.getById(prevTrackerId, true) : null;
          if (updated) {
            await syncPersonalTxTopicMirror({
              env,
              tg,
              ws,
              tx: updated,
              targetTracker,
              previousMirrorMessageId: prevMirrorId,
            }).catch(() => undefined);
            if (updated.source_chat_id && updated.source_message_id) {
              await renderAndSyncTxCard({
                env,
                tg,
                ws,
                tx: updated,
                chatId: updated.source_chat_id,
                messageId: updated.source_message_id,
              }).catch(() => undefined);
            }
          }
          ctx.waitUntil(
            Promise.all([
              refreshPinnedDashboard(env, tg, ws),
              currentTrackerId
                ? refreshTrackerPinnedDashboard(env, tg, ws, currentTrackerId)
                : Promise.resolve(),
              prevTrackerId
                ? refreshTrackerPinnedDashboard(env, tg, ws, prevTrackerId)
                : Promise.resolve(),
            ])
          );
        }
      } else if (kind === "TRACKER_BUDGET") {
        const trackerId = Number(payload.trackerId);
        const prevBudgetPaise = Number(payload.prevBudgetPaise ?? 0);
        if (Number.isInteger(trackerId)) {
          await trackers.setBudget(trackerId, prevBudgetPaise);
          ctx.waitUntil(refreshTrackerPinnedDashboard(env, tg, ws, trackerId));
        }
      } else if (kind === "TRACKER_DETACH") {
        const trackerId = Number(payload.trackerId);
        const detachedTxIds = Array.isArray(payload.detachedTxIds)
          ? (payload.detachedTxIds as string[])
          : [];
        const prevThreadId =
          payload.previousThreadId !== undefined ? (payload.previousThreadId as number | null) : null;
        if (Number.isInteger(trackerId)) {
          await trackers.reattachTransactions(trackerId, detachedTxIds, prevThreadId);
          ctx.waitUntil(
            Promise.all([
              refreshPinnedDashboard(env, tg, ws),
              prevThreadId ? refreshTrackerPinnedDashboard(env, tg, ws, trackerId) : Promise.resolve(),
            ])
          );
        }
      } else if (kind === "TRACKER_IMPORT") {
        const trackerId = Number(payload.trackerId);
        const txIds = Array.isArray(payload.txIds) ? (payload.txIds as string[]) : [];
        const itemIds = Array.isArray(payload.itemIds) ? (payload.itemIds as string[]) : [];
        await trackers.undoBatchImport(txIds, itemIds);
        ctx.waitUntil(
          Promise.all([
            refreshPinnedDashboard(env, tg, ws),
            Number.isInteger(trackerId)
              ? refreshTrackerPinnedDashboard(env, tg, ws, trackerId)
              : Promise.resolve(),
          ])
        );
      } else if (kind === "TRACKER_ENTRY_STATUS") {
        const trackerId = Number(payload.trackerId);
        const txId = String(payload.txId || "");
        const prevStatus = payload.prevStatus === "CLEARED" ? "CLEARED" : "PENDING";
        if (txId) {
          await trackers.setExpenseStatus(txId, prevStatus);
          ctx.waitUntil(
            Number.isInteger(trackerId)
              ? refreshTrackerPinnedDashboard(env, tg, ws, trackerId)
              : Promise.resolve()
          );
        }
      } else if (kind === "TRACKER_ENTRY_DEL") {
        const trackerId = Number(payload.trackerId);
        const entryId = String(payload.entryId || "");
        if (Number.isInteger(trackerId) && entryId) {
          await trackers.setLedgerEntryActive(trackerId, entryId, true);
          ctx.waitUntil(
            Promise.all([
              refreshPinnedDashboard(env, tg, ws),
              refreshTrackerPinnedDashboard(env, tg, ws, trackerId),
            ])
          );
        }
      } else if (kind === "MIRROR_MODE") {
        const eventId = Number(payload.eventId);
        const prevMode = payload.prevMode as MirrorMode;
        if (Number.isInteger(eventId) && (prevMode === "READ_ONLY" || prevMode === "COLLAB")) {
          const [updated, evt] = await Promise.all([
            mirrors.setMode(eventId, prevMode),
            events.getById(eventId),
          ]);
          if (updated && evt && updated.is_paused !== 1) {
            ctx.waitUntil(
              sendToEventGroupWithRecovery({
                env,
                tg,
                ws,
                mirror: updated,
                text: renderMirrorModeNotice(evt.tag, prevMode),
                silent: true,
              })
            );
          }
        }
      } else if (kind === "MIRROR_PAUSE") {
        const eventId = Number(payload.eventId);
        const prevPaused = Boolean(payload.prevPaused);
        if (Number.isInteger(eventId)) {
          const [updated, evt] = await Promise.all([
            mirrors.setPaused(eventId, prevPaused),
            events.getById(eventId),
          ]);
          if (updated && evt) {
            ctx.waitUntil(
              (async () => {
                await sendToEventGroupWithRecovery({
                  env,
                  tg,
                  ws,
                  mirror: updated,
                  text: renderMirrorPauseNotice(evt.tag, prevPaused),
                  silent: true,
                  bypassPause: true,
                });
                if (!prevPaused) {
                  await refreshEventPinnedDashboards(env, tg, ws, evt.id, { targetSurface: "MIRROR" });
                }
              })()
            );
          }
        }
      }

      await markAuditMessageUndone({
        tg,
        chatId: msg.chat.id,
        messageId: msg.message_id,
        existingText: msg.text,
        actorLabel,
      });
      await tg.answerCallbackQuery(cq.id, "Change undone");
      return true;
    }
  }

  await tg.answerCallbackQuery(cq.id, "Undo unavailable for this log.", true);
  return true;
}
