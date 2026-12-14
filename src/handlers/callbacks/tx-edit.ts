// Event Expense Edit & Collaborative Member Edit Request Approval Workflow
// Owner can edit Amount, Note, or Category directly with full Audit Log Undo.
// In Collaborative Mirror mode, Event Group members can submit edit requests on Amount, Note,
// or Category which forward to the private #Event topic for Event Manager approval.

import { isValidCategory } from "../../config/categories";
import {
  CB,
  LEDGER_PROMPT_TTL_SECONDS,
  RECEIPT_VERIFY_TTL_SECONDS,
  UNDO_TTL_SECONDS,
} from "../../config/constants";
import { ActionsRepo } from "../../db/actions";
import { EventsRepo } from "../../db/events";
import { LedgerRepo, TxRecord } from "../../db/ledger";
import { MirrorsRepo } from "../../db/mirrors";
import { UsersRepo } from "../../db/users";
import { displayHandle, formatINR, parseRupeesToPaise } from "../../domain/money";
import { logAuditEvent } from "../../services/audit";
import { refreshEventPinnedDashboards, refreshPinnedDashboard } from "../../services/dashboard";
import { getOwnerId, isOwner } from "../../services/security";
import { TelegramClient } from "../../services/telegram";
import {
  Category,
  EventMirrorRecord,
  PendingActionRecord,
  UserRecord,
  WorkspaceConfig,
} from "../../types/domain";
import { Env } from "../../types/env";
import { TelegramCallbackQuery, TelegramMessage } from "../../types/telegram";
import {
  renderPendingEditAckCard,
  renderPendingEditApprovalCard,
  renderTxEditMenuCard,
  renderTxEditPromptCard,
} from "../../ui/cards";
import { escapeHTML } from "../../ui/html";
import {
  promptCancelKeyboard,
  txEditApprovalKeyboard,
  txEditCategoryKeyboard,
  txEditFieldKeyboard,
  txEditPendingAckKeyboard,
} from "../../ui/keyboards";
import { renderAndSyncTxCard } from "./tx";

type EditField = "AMOUNT" | "NOTE" | "CATEGORY";

interface TxEditPromptPayload {
  txId: string;
  field: "AMOUNT" | "NOTE";
  chatId: string;
  threadId: number;
  promptMessageId: number | null;
  slipChatId: string;
  slipMessageId: number;
  isMemberRequest: boolean;
}

interface TxEditApprovePayload {
  txId: string;
  eventId: number;
  eventTag: string;
  field: EditField;
  fieldLabel: string;
  oldValue: string;
  newValue: string;
  newAmountPaise?: number;
  newDescription?: string;
  newCategory?: Category;
  submitterUserId: number;
  submitterTelegramId: number;
  submitterLabel: string;
  groupChatId: string;
  ackMessageId: number | null;
  vaultApprovalMsgId: number | null;
}

async function applyOwnerDirectEdit(params: {
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  tx: TxRecord;
  actor: UserRecord;
  actorLabel: string;
  patch: { amountPaise?: number; description?: string; category?: Category };
  summaryDetail: string;
  editCardChatId?: string | number;
  editCardMessageId?: number | null;
}): Promise<boolean> {
  const { env, tg, ctx, ws, tx, actor, actorLabel, patch, summaryDetail } = params;
  const ledger = new LedgerRepo(env.DB);
  const actions = new ActionsRepo(env.DB);

  const ok = await ledger.updateTransactionFields(tx.id, patch);
  if (!ok) return false;

  const updated = await ledger.getTransaction(tx.id);
  if (!updated) return false;

  const undoToken = await actions.stagePendingAction({
    actionType: "AUDIT_UNDO",
    actorTelegramId: actor.telegram_id,
    payload: {
      kind: "TX_EDIT",
      txId: tx.id,
      ...(patch.amountPaise !== undefined ? { prevAmountPaise: tx.amount_paise } : {}),
      ...(patch.description !== undefined ? { prevDescription: tx.description } : {}),
      ...(patch.category !== undefined ? { prevCategory: tx.category } : {}),
    },
    ttlSeconds: UNDO_TTL_SECONDS,
  });

  // Sync original Vault / Mirror slip cards
  if (updated.source_chat_id && updated.source_message_id) {
    await renderAndSyncTxCard({
      env,
      tg,
      ws,
      tx: updated,
      chatId: updated.source_chat_id,
      messageId: updated.source_message_id,
    });
  } else if (params.editCardChatId && params.editCardMessageId) {
    await renderAndSyncTxCard({
      env,
      tg,
      ws,
      tx: updated,
      chatId: params.editCardChatId,
      messageId: params.editCardMessageId,
    });
  }

  ctx.waitUntil(
    Promise.all([
      refreshPinnedDashboard(env, tg, ws),
      updated.event_id ? refreshEventPinnedDashboards(env, tg, ws, updated.event_id) : Promise.resolve(),
      logAuditEvent({
        env,
        tg,
        ws,
        action: "TX_EDIT",
        actorUserId: actor.id,
        actorLabel,
        refType: "TX",
        refId: updated.id,
        details: summaryDetail,
        undoAction: { code: "ACT", ref: undoToken },
      }),
    ])
  );

  return true;
}

async function submitMemberEditRequest(params: {
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
  tx: TxRecord;
  actor: UserRecord;
  actorLabel: string;
  groupChatId: string;
  ackEditMessageId?: number | null;
  field: EditField;
  fieldLabel: string;
  oldValue: string;
  newValue: string;
  newAmountPaise?: number;
  newDescription?: string;
  newCategory?: Category;
}): Promise<boolean> {
  const {
    env,
    tg,
    ws,
    tx,
    actor,
    actorLabel,
    groupChatId,
    ackEditMessageId,
    field,
    fieldLabel,
    oldValue,
    newValue,
    newAmountPaise,
    newDescription,
    newCategory,
  } = params;

  if (!tx.event_id || !ws.supergroup_id) return false;
  const ownerTgId = getOwnerId(env);
  if (!ownerTgId) return false;

  const event = await new EventsRepo(env.DB).getById(tx.event_id);
  if (!event) return false;

  const actions = new ActionsRepo(env.DB);
  const payload: TxEditApprovePayload = {
    txId: tx.id,
    eventId: event.id,
    eventTag: event.tag,
    field,
    fieldLabel,
    oldValue,
    newValue,
    newAmountPaise,
    newDescription,
    newCategory,
    submitterUserId: actor.id,
    submitterTelegramId: actor.telegram_id,
    submitterLabel: actorLabel,
    groupChatId,
    ackMessageId: ackEditMessageId ?? null,
    vaultApprovalMsgId: null,
  };

  const token = await actions.stagePendingAction({
    prefix: "ACT",
    actionType: "TX_EDIT_APPROVE",
    actorTelegramId: ownerTgId,
    ttlSeconds: RECEIPT_VERIFY_TTL_SECONDS,
    payload: { ...payload },
  });

  // 1. Update or send Ack card in Event Group
  const ackText = renderPendingEditAckCard({
    txId: tx.id,
    submitterLabel: actorLabel,
    fieldLabel,
    newValue,
  });
  const ackMarkup = txEditPendingAckKeyboard(token);

  let finalAckMsgId: number | null = ackEditMessageId ?? null;
  if (ackEditMessageId) {
    const edited = await tg.safeEditMessageText({
      chat_id: groupChatId,
      message_id: ackEditMessageId,
      text: ackText,
      reply_markup: ackMarkup,
    });
    if (!edited.ok) {
      const sent = await tg.sendMessage({
        chat_id: groupChatId,
        text: ackText,
        reply_markup: ackMarkup,
        silent: true,
      });
      finalAckMsgId = sent.result?.message_id ?? null;
    }
  } else {
    const sent = await tg.sendMessage({
      chat_id: groupChatId,
      text: ackText,
      reply_markup: ackMarkup,
      silent: true,
    });
    finalAckMsgId = sent.result?.message_id ?? null;
  }

  // 2. Send sounded Approval Card into private #Event topic
  const approvalSent = await tg.sendMessage({
    chat_id: ws.supergroup_id,
    message_thread_id: event.thread_id,
    text: renderPendingEditApprovalCard({
      txId: tx.id,
      eventTag: event.tag,
      submitterLabel: actorLabel,
      fieldLabel,
      oldValue,
      newValue,
      currentSummary: `${formatINR(tx.amount_paise)} — ${tx.description}`,
    }),
    reply_markup: txEditApprovalKeyboard(token),
    silent: false,
  });

  const vaultApprovalMsgId = approvalSent.ok ? (approvalSent.result?.message_id ?? null) : null;
  payload.ackMessageId = finalAckMsgId;
  payload.vaultApprovalMsgId = vaultApprovalMsgId;
  await env.DB.prepare("UPDATE pending_actions SET payload_json = ? WHERE token = ?")
    .bind(JSON.stringify(payload), token)
    .run()
    .catch(() => undefined);

  return true;
}

export async function handleTxEditCallbacks(params: {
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

  const isTxEditCallback =
    data.startsWith(CB.TX_EDIT_OPEN) ||
    data.startsWith(CB.TX_EDIT_FIELD) ||
    data.startsWith(CB.TX_EDIT_CAT) ||
    data.startsWith(CB.TX_EDIT_APPROVE) ||
    data.startsWith(CB.TX_EDIT_REJECT) ||
    data.startsWith(CB.TX_EDIT_CANCEL);

  if (!isTxEditCallback) return false;

  const msg = cq.message;
  if (!msg) {
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  const ledger = new LedgerRepo(env.DB);
  const actions = new ActionsRepo(env.DB);

  // 1. Open Edit / Request Edit Menu
  if (data.startsWith(CB.TX_EDIT_OPEN)) {
    const txId = data.slice(CB.TX_EDIT_OPEN.length);
    const tx = await ledger.getTransaction(txId);
    if (!tx || tx.is_active === 0 || !tx.event_id) {
      await tg.answerCallbackQuery(cq.id, "Expense not found.", true);
      return true;
    }

    if (!ownerActor) {
      if (!activeMirror || activeMirror.event_id !== tx.event_id) {
        await tg.answerCallbackQuery(cq.id, "Only the Event Manager can edit expenses.", true);
        return true;
      }
      if (activeMirror.is_paused === 1) {
        await tg.answerCallbackQuery(
          cq.id,
          "Mirror sync is currently paused by the Event Manager.",
          true
        );
        return true;
      }
      if (activeMirror.mode !== "COLLAB") {
        await tg.answerCallbackQuery(
          cq.id,
          "Event Manager Only mode is active. Edits are disabled for members.",
          true
        );
        return true;
      }
    }

    const isMemberRequest = !ownerActor;
    const text = renderTxEditMenuCard({
      txId: tx.id,
      amountPaise: tx.amount_paise,
      description: tx.description,
      category: tx.category,
      eventTag: tx.event_tag,
      isMemberRequest,
    });
    const markup = txEditFieldKeyboard(tx.id);

    // For Event Group members tapping Request Edit on the shared slip, post a separate card so we never overwrite the shared slip
    if (isMemberRequest && tx.mirror_message_id === msg.message_id) {
      await tg.sendMessage({
        chat_id: msg.chat.id,
        text,
        reply_markup: markup,
        silent: true,
      });
    } else {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text,
        reply_markup: markup,
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 2. Choose Field to Edit (A = Amount, N = Note, C = Category)
  if (data.startsWith(CB.TX_EDIT_FIELD)) {
    const rest = data.slice(CB.TX_EDIT_FIELD.length);
    const sep = rest.lastIndexOf(":");
    const txId = sep >= 0 ? rest.slice(0, sep) : "";
    const code = sep >= 0 ? rest.slice(sep + 1) : "";
    const tx = txId ? await ledger.getTransaction(txId) : null;
    if (!tx || tx.is_active === 0 || !tx.event_id) {
      await tg.answerCallbackQuery(cq.id, "Expense not found.", true);
      return true;
    }

    const isMemberRequest = !ownerActor;
    if (isMemberRequest) {
      if (
        !activeMirror ||
        activeMirror.event_id !== tx.event_id ||
        activeMirror.mode !== "COLLAB" ||
        activeMirror.is_paused === 1
      ) {
        await tg.answerCallbackQuery(cq.id, "Member edits are currently disabled.", true);
        return true;
      }
    }

    if (code === "C") {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: txEditCategoryKeyboard(tx.id),
      });
      await tg.answerCallbackQuery(cq.id, "Pick a category");
      return true;
    }

    if (code === "A" || code === "N") {
      const field: "AMOUNT" | "NOTE" = code === "A" ? "AMOUNT" : "NOTE";
      const chatId = String(msg.chat.id);
      const slotThreadId = msg.message_thread_id ?? 0;
      await actions.clearPromptsForSlot(chatId, slotThreadId, cq.from.id);

      const promptText = renderTxEditPromptCard({
        txId: tx.id,
        field,
        currentValue: field === "AMOUNT" ? formatINR(tx.amount_paise) : tx.description,
        isMemberRequest,
      });

      const isSharedSlipMessage =
        msg.message_id === tx.source_message_id || msg.message_id === tx.mirror_message_id;

      let promptMessageId: number | null = null;
      if (isSharedSlipMessage) {
        // Restore original slip immediately and send a clean prompt message below it
        await renderAndSyncTxCard({
          env,
          tg,
          ws,
          tx,
          chatId: msg.chat.id,
          messageId: msg.message_id,
        });
        const sent = await tg.sendMessage({
          chat_id: msg.chat.id,
          message_thread_id: msg.message_thread_id,
          text: promptText,
          silent: true,
        });
        promptMessageId = sent.ok && sent.result?.message_id ? sent.result.message_id : null;
      } else {
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          text: promptText,
        });
        promptMessageId = msg.message_id;
      }

      const token = await actions.stagePendingAction({
        actionType: "TX_EDIT_PROMPT",
        actorTelegramId: cq.from.id,
        ttlSeconds: LEDGER_PROMPT_TTL_SECONDS,
        payload: {
          txId: tx.id,
          field,
          chatId,
          threadId: slotThreadId,
          promptMessageId,
          slipChatId: tx.source_chat_id || chatId,
          slipMessageId: tx.source_message_id ?? msg.message_id,
          isMemberRequest,
        } satisfies TxEditPromptPayload,
      });

      if (promptMessageId) {
        await tg.safeEditReplyMarkup({
          chat_id: msg.chat.id,
          message_id: promptMessageId,
          reply_markup: promptCancelKeyboard(token),
        });
      }
      await tg.answerCallbackQuery(
        cq.id,
        field === "AMOUNT" ? "Send the new amount" : "Send the updated note"
      );
      return true;
    }

    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 3. Category Selected Inside Edit Menu (Direct for Owner; Approval Request for Collab Member)
  if (data.startsWith(CB.TX_EDIT_CAT)) {
    const rest = data.slice(CB.TX_EDIT_CAT.length);
    const sep = rest.indexOf(":");
    const txId = sep >= 0 ? rest.slice(0, sep) : "";
    const cat = sep >= 0 ? rest.slice(sep + 1) : "";
    if (!txId || !isValidCategory(cat)) {
      await tg.answerCallbackQuery(cq.id, "Invalid category.", true);
      return true;
    }

    const tx = await ledger.getTransaction(txId);
    if (!tx || tx.is_active === 0 || !tx.event_id) {
      await tg.answerCallbackQuery(cq.id, "Expense not found.", true);
      return true;
    }

    if (ownerActor) {
      await applyOwnerDirectEdit({
        env,
        tg,
        ctx,
        ws,
        tx,
        actor,
        actorLabel,
        patch: { category: cat },
        summaryDetail: `changed ${tx.id} category (${tx.category} -> ${cat})`,
        editCardChatId: msg.chat.id,
        editCardMessageId: msg.message_id,
      });
      await tg.answerCallbackQuery(cq.id, `Category: ${cat}`);
      return true;
    }

    if (
      !activeMirror ||
      activeMirror.event_id !== tx.event_id ||
      activeMirror.mode !== "COLLAB" ||
      activeMirror.is_paused === 1
    ) {
      await tg.answerCallbackQuery(cq.id, "Member edits are currently disabled.", true);
      return true;
    }

    const ok = await submitMemberEditRequest({
      env,
      tg,
      ws,
      tx,
      actor,
      actorLabel,
      groupChatId: String(msg.chat.id),
      ackEditMessageId: msg.message_id === tx.mirror_message_id ? null : msg.message_id,
      field: "CATEGORY",
      fieldLabel: "Category",
      oldValue: tx.category,
      newValue: cat,
      newCategory: cat,
    });
    await tg.answerCallbackQuery(
      cq.id,
      ok ? "Edit request sent for approval" : "Could not submit edit request.",
      !ok
    );
    return true;
  }

  // 4. Owner Approves Member Edit Request
  if (data.startsWith(CB.TX_EDIT_APPROVE)) {
    if (!ownerActor) {
      await tg.answerCallbackQuery(cq.id, "Owner only.", true);
      return true;
    }
    const token = data.slice(CB.TX_EDIT_APPROVE.length);
    const pending = await actions.consumePendingAction(token, cq.from.id);
    if (!pending || pending.action_type !== "TX_EDIT_APPROVE") {
      await tg.answerCallbackQuery(cq.id, "Edit request expired or already handled.", true);
      return true;
    }

    const payload = JSON.parse(pending.payload_json) as TxEditApprovePayload;
    const tx = await ledger.getTransaction(payload.txId);
    if (!tx || tx.is_active === 0) {
      await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Expense no longer active.</i>`);
      await tg.answerCallbackQuery(cq.id, "Expense no longer active.", true);
      return true;
    }

    const patch: { amountPaise?: number; description?: string; category?: Category } = {};
    if (payload.newAmountPaise !== undefined) patch.amountPaise = payload.newAmountPaise;
    if (payload.newDescription !== undefined) patch.description = payload.newDescription;
    if (payload.newCategory !== undefined) patch.category = payload.newCategory;

    const ok = await ledger.updateTransactionFields(tx.id, patch);
    const updated = ok ? await ledger.getTransaction(tx.id) : null;
    if (!ok || !updated) {
      await tg.answerCallbackQuery(cq.id, "Could not apply edit.", true);
      return true;
    }

    const undoToken = await actions.stagePendingAction({
      actionType: "AUDIT_UNDO",
      actorTelegramId: actor.telegram_id,
      payload: {
        kind: "TX_EDIT",
        txId: tx.id,
        ...(patch.amountPaise !== undefined ? { prevAmountPaise: tx.amount_paise } : {}),
        ...(patch.description !== undefined ? { prevDescription: tx.description } : {}),
        ...(patch.category !== undefined ? { prevCategory: tx.category } : {}),
      },
      ttlSeconds: UNDO_TTL_SECONDS,
    });

    if (updated.source_chat_id && updated.source_message_id) {
      await renderAndSyncTxCard({
        env,
        tg,
        ws,
        tx: updated,
        chatId: updated.source_chat_id,
        messageId: updated.source_message_id,
      });
    }

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: `<b>Edit Approved</b> · <code>${escapeHTML(tx.id)}</code>\n${escapeHTML(payload.fieldLabel)}: ${escapeHTML(payload.oldValue)} → <b>${escapeHTML(payload.newValue)}</b> <i>(requested by ${escapeHTML(payload.submitterLabel)})</i>`,
      reply_markup: { inline_keyboard: [] },
    });

    if (payload.groupChatId && payload.ackMessageId) {
      await tg
        .safeEditMessageText({
          chat_id: payload.groupChatId,
          message_id: payload.ackMessageId,
          text: `<b>Edit Approved</b> · <code>${escapeHTML(tx.id)}</code>\n${escapeHTML(payload.fieldLabel)} updated to <b>${escapeHTML(payload.newValue)}</b>.`,
          reply_markup: { inline_keyboard: [] },
        })
        .catch(() => undefined);
    }

    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        refreshEventPinnedDashboards(env, tg, ws, payload.eventId),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TX_EDIT_APPROVE",
          actorUserId: actor.id,
          actorLabel,
          refType: "TX",
          refId: tx.id,
          details: `approved edit on ${tx.id} (${payload.fieldLabel}: ${payload.oldValue} -> ${payload.newValue}, by ${payload.submitterLabel})`,
          undoAction: { code: "ACT", ref: undoToken },
        }),
      ])
    );

    await tg.answerCallbackQuery(cq.id, "Edit approved & synced");
    return true;
  }

  // 5. Owner Declines Member Edit Request
  if (data.startsWith(CB.TX_EDIT_REJECT)) {
    if (!ownerActor) {
      await tg.answerCallbackQuery(cq.id, "Owner only.", true);
      return true;
    }
    const token = data.slice(CB.TX_EDIT_REJECT.length);
    const pending = await actions.consumePendingAction(token, cq.from.id);
    if (!pending || pending.action_type !== "TX_EDIT_APPROVE") {
      await tg.answerCallbackQuery(cq.id, "Edit request expired or already handled.", true);
      return true;
    }
    const payload = JSON.parse(pending.payload_json) as TxEditApprovePayload;

    await tg.deleteOrRedact(
      msg.chat.id,
      msg.message_id,
      `<i>Edit declined · ${escapeHTML(payload.txId)}</i>`
    );

    if (payload.groupChatId && payload.ackMessageId) {
      await tg
        .safeEditMessageText({
          chat_id: payload.groupChatId,
          message_id: payload.ackMessageId,
          text: `<i>Edit request for <code>${escapeHTML(payload.txId)}</code> (${escapeHTML(payload.fieldLabel)}: ${escapeHTML(payload.newValue)}) was declined by the Event Manager.</i>`,
          reply_markup: { inline_keyboard: [] },
        })
        .catch(() => undefined);
    }

    ctx.waitUntil(
      logAuditEvent({
        env,
        tg,
        ws,
        action: "TX_EDIT_REJECT",
        actorUserId: actor.id,
        actorLabel,
        refType: "TX",
        refId: payload.txId,
        details: `declined edit on ${payload.txId} (${payload.fieldLabel}: ${payload.newValue}, by ${payload.submitterLabel})`,
      })
    );

    await tg.answerCallbackQuery(cq.id, "Edit declined");
    return true;
  }

  // 6. Member (or Owner) Cancels Pending Edit Request from Event Group Ack
  if (data.startsWith(CB.TX_EDIT_CANCEL)) {
    const token = data.slice(CB.TX_EDIT_CANCEL.length);
    const pending = await actions.getPendingAction(token);
    if (!pending || pending.action_type !== "TX_EDIT_APPROVE") {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Already processed.");
      return true;
    }

    const payload = JSON.parse(pending.payload_json) as TxEditApprovePayload;
    if (!ownerActor && payload.submitterTelegramId !== cq.from.id) {
      await tg.answerCallbackQuery(cq.id, "Only the requester can cancel this edit.", true);
      return true;
    }

    await actions.deletePendingAction(token);
    await tg.deleteOrRedact(
      msg.chat.id,
      msg.message_id,
      `<i>Edit request cancelled · ${escapeHTML(payload.txId)}</i>`
    );
    if (ws.supergroup_id && payload.vaultApprovalMsgId) {
      await tg
        .deleteOrRedact(
          ws.supergroup_id,
          payload.vaultApprovalMsgId,
          `<i>Edit request cancelled by ${escapeHTML(payload.submitterLabel)}.</i>`
        )
        .catch(() => undefined);
    }
    await tg.answerCallbackQuery(cq.id, "Edit request cancelled");
    return true;
  }

  return false;
}

export async function handleTxEditPromptReply(params: {
  msg: TelegramMessage;
  prompt: PendingActionRecord;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  activeMirror: EventMirrorRecord | null;
}): Promise<Response> {
  const { msg, prompt, env, tg, ctx, ws, activeMirror } = params;
  if (!msg.from || !msg.text) return new Response("OK");

  const text = msg.text.trim();
  const actions = new ActionsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);
  const users = new UsersRepo(env.DB);
  const payload = JSON.parse(prompt.payload_json) as TxEditPromptPayload;

  if (text.toLowerCase() === "cancel") {
    await actions.deletePendingAction(prompt.token);
    if (payload.promptMessageId) {
      await tg
        .deleteOrRedact(msg.chat.id, payload.promptMessageId, `<i>Edit cancelled.</i>`)
        .catch(() => undefined);
    }
    return new Response("OK");
  }

  const tx = await ledger.getTransaction(payload.txId);
  if (!tx || tx.is_active === 0 || !tx.event_id) {
    await actions.deletePendingAction(prompt.token);
    return new Response("OK");
  }

  const ownerActor = isOwner(env, msg.from.id);
  if (!ownerActor) {
    if (
      !activeMirror ||
      activeMirror.event_id !== tx.event_id ||
      activeMirror.mode !== "COLLAB" ||
      activeMirror.is_paused === 1
    ) {
      await actions.deletePendingAction(prompt.token);
      if (payload.promptMessageId) {
        await tg
          .deleteOrRedact(
            msg.chat.id,
            payload.promptMessageId,
            `<i>Member edits are currently disabled.</i>`
          )
          .catch(() => undefined);
      }
      return new Response("OK");
    }
  }

  const actor = await users.syncUser(msg.from);
  const actorLabel = displayHandle(actor.username, actor.first_name);

  if (payload.field === "AMOUNT") {
    const cleaned = text
      .replace(/^(?:₹|rs\.?|inr)\s*/i, "")
      .replace(/\s*(?:₹|rs\.?|inr|\/-)$/i, "");
    const nextPaise = parseRupeesToPaise(cleaned);
    if (nextPaise <= 0 || /^\d{10,}$/.test(cleaned)) {
      if (payload.promptMessageId) {
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: payload.promptMessageId,
          text: renderTxEditPromptCard({
            txId: tx.id,
            field: "AMOUNT",
            currentValue: formatINR(tx.amount_paise),
            isMemberRequest: !ownerActor,
            errorHint: "Please enter a valid positive amount (e.g. 650 or 1.2k).",
          }),
          reply_markup: promptCancelKeyboard(prompt.token),
        });
      }
      return new Response("OK");
    }

    const consumed = await actions.consumePendingAction(prompt.token, msg.from.id);
    if (!consumed) return new Response("OK");

    if (ownerActor) {
      await applyOwnerDirectEdit({
        env,
        tg,
        ctx,
        ws,
        tx,
        actor,
        actorLabel,
        patch: { amountPaise: nextPaise },
        summaryDetail: `updated ${tx.id} amount (${formatINR(tx.amount_paise)} -> ${formatINR(nextPaise)})`,
      });
      if (payload.promptMessageId) {
        await tg
          .deleteOrRedact(
            msg.chat.id,
            payload.promptMessageId,
            `<i>Updated ${escapeHTML(tx.id)} amount to ${escapeHTML(formatINR(nextPaise))}.</i>`
          )
          .catch(() => undefined);
      }
      return new Response("OK");
    }

    await submitMemberEditRequest({
      env,
      tg,
      ws,
      tx,
      actor,
      actorLabel,
      groupChatId: String(msg.chat.id),
      ackEditMessageId: payload.promptMessageId,
      field: "AMOUNT",
      fieldLabel: "Amount",
      oldValue: formatINR(tx.amount_paise),
      newValue: formatINR(nextPaise),
      newAmountPaise: nextPaise,
    });
    return new Response("OK");
  }

  // NOTE field
  const nextDesc = text.replace(/\s+/g, " ").slice(0, 120);
  if (!nextDesc) {
    if (payload.promptMessageId) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: payload.promptMessageId,
        text: renderTxEditPromptCard({
          txId: tx.id,
          field: "NOTE",
          currentValue: tx.description,
          isMemberRequest: !ownerActor,
          errorHint: "Please send a non-empty note.",
        }),
        reply_markup: promptCancelKeyboard(prompt.token),
      });
    }
    return new Response("OK");
  }

  const consumed = await actions.consumePendingAction(prompt.token, msg.from.id);
  if (!consumed) return new Response("OK");

  if (ownerActor) {
    await applyOwnerDirectEdit({
      env,
      tg,
      ctx,
      ws,
      tx,
      actor,
      actorLabel,
      patch: { description: nextDesc },
      summaryDetail: `updated ${tx.id} note ("${tx.description}" -> "${nextDesc}")`,
    });
    if (payload.promptMessageId) {
      await tg
        .deleteOrRedact(
          msg.chat.id,
          payload.promptMessageId,
          `<i>Updated ${escapeHTML(tx.id)} note to "${escapeHTML(nextDesc)}".</i>`
        )
        .catch(() => undefined);
    }
    return new Response("OK");
  }

  await submitMemberEditRequest({
    env,
    tg,
    ws,
    tx,
    actor,
    actorLabel,
    groupChatId: String(msg.chat.id),
    ackEditMessageId: payload.promptMessageId,
    field: "NOTE",
    fieldLabel: "Note",
    oldValue: tx.description,
    newValue: nextDesc,
    newDescription: nextDesc,
  });
  return new Response("OK");
}
