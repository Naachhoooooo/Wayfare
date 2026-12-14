import { CB } from "../../config/constants";
import { LedgerRepo } from "../../db/ledger";
import { MirrorsRepo } from "../../db/mirrors";
import { formatINR } from "../../domain/money";
import { logAuditEvent } from "../../services/audit";
import { refreshEventPinnedDashboards } from "../../services/dashboard";
import { deleteOrRedactMirroredCard, editMirroredCard } from "../../services/mirror";
import { TelegramClient } from "../../services/telegram";
import { Env } from "../../types/env";
import { UserRecord, WorkspaceConfig } from "../../types/domain";
import { TelegramCallbackQuery } from "../../types/telegram";
import { renderDepositCard } from "../../ui/cards";
import { escapeHTML } from "../../ui/html";
import { depositOwnerKeyboard } from "../../ui/keyboards";
import { restoreEntityById } from "./tx";

export async function handlePoolCallbacks(params: {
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
  const msg = cq.message;
  const isPoolAction =
    data.startsWith(CB.DEP_METHOD) ||
    data.startsWith(CB.DEP_UNDO) ||
    data.startsWith(CB.DEP_RESTORE) ||
    data.startsWith(CB.SWP_UNDO) ||
    data.startsWith(CB.SWP_RESTORE) ||
    data.startsWith(CB.ADJ_UNDO) ||
    data.startsWith(CB.ADJ_RESTORE);

  if (!isPoolAction) return false;
  if (!ownerActor || !msg) {
    await tg.answerCallbackQuery(cq.id, "Owner only.", true);
    return true;
  }

  const ledger = new LedgerRepo(env.DB);
  const mirrors = new MirrorsRepo(env.DB);

  // Toggle Deposit Payment Method (UPI <-> CASH)
  if (data.startsWith(CB.DEP_METHOD)) {
    const depId = data.slice(CB.DEP_METHOD.length);
    const nextMethod = await ledger.toggleDepositMethod(depId);
    const dep = await ledger.getDeposit(depId);
    if (!nextMethod || !dep) {
      await tg.answerCallbackQuery(cq.id, "Deposit not found.", true);
      return true;
    }
    const summary = await ledger.getPoolSummary(dep.event_id);
    const cardText = renderDepositCard({
      depId: dep.id,
      eventTag: dep.event_tag,
      depositorLabel: dep.depositor_label,
      custodianName: summary?.custodianName || actorLabel,
      paymentMethod: nextMethod,
      amountPaise: dep.amount_paise,
      upiLeft: summary?.upiLeft ?? 0,
      cashLeft: summary?.cashLeft ?? 0,
    });
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: cardText,
      reply_markup: depositOwnerKeyboard(dep.id, nextMethod),
    });

    const mirror = await mirrors.getByEventId(dep.event_id);
    if (mirror && dep.mirror_message_id) {
      await editMirroredCard({ tg, mirror, mirrorMessageId: dep.mirror_message_id, text: cardText });
    }
    ctx.waitUntil(refreshEventPinnedDashboards(env, tg, ws, dep.event_id));
    await tg.answerCallbackQuery(cq.id, `Deposit method: ${nextMethod}`);
    return true;
  }

  // Deposit Undo (Card Delete + Audit Log Restore)
  if (data.startsWith(CB.DEP_UNDO)) {
    const depId = data.slice(CB.DEP_UNDO.length);
    const dep = await ledger.getDeposit(depId);
    if (!dep || dep.is_active === 0) {
      await tg.answerCallbackQuery(cq.id, "Already removed.", true);
      return true;
    }
    await ledger.setDepositActive(dep.id, dep.event_id, false);
    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Removed · ${escapeHTML(dep.id)}</i>`);
    const mirror = await mirrors.getByEventId(dep.event_id);
    if (mirror && dep.mirror_message_id) {
      await deleteOrRedactMirroredCard({
        tg,
        mirror,
        mirrorMessageId: dep.mirror_message_id,
        fallbackHtml: `<i>Removed · ${escapeHTML(dep.id)}</i>`,
      });
    }
    await tg.answerCallbackQuery(cq.id, "Deposit removed (Restore in Audit Log)");
    ctx.waitUntil(
      Promise.all([
        refreshEventPinnedDashboards(env, tg, ws, dep.event_id),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "DEPOSIT_UNDO",
          actorUserId: actor.id,
          actorLabel,
          refType: "DEP",
          refId: dep.id,
          includeRestore: true,
          details: `removed ${dep.id} (${formatINR(dep.amount_paise)} ${dep.payment_method}, ${dep.event_tag})`,
        }),
      ])
    );
    return true;
  }

  // Pool Swap Undo (Card Delete + Audit Log Restore)
  if (data.startsWith(CB.SWP_UNDO)) {
    const swpId = data.slice(CB.SWP_UNDO.length);
    const swp = await ledger.getKittySwap(swpId);
    if (!swp || swp.is_active === 0) {
      await tg.answerCallbackQuery(cq.id, "Already removed.", true);
      return true;
    }
    await ledger.setKittySwapActive(swp.id, false);
    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Removed · ${escapeHTML(swp.id)}</i>`);
    const mirror = await mirrors.getByEventId(swp.event_id);
    if (mirror && swp.mirror_message_id) {
      await deleteOrRedactMirroredCard({
        tg,
        mirror,
        mirrorMessageId: swp.mirror_message_id,
        fallbackHtml: `<i>Removed · ${escapeHTML(swp.id)}</i>`,
      });
    }
    await tg.answerCallbackQuery(cq.id, "Swap removed (Restore in Audit Log)");
    ctx.waitUntil(
      Promise.all([
        refreshEventPinnedDashboards(env, tg, ws, swp.event_id),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "POOL_SWAP_UNDO",
          actorUserId: actor.id,
          actorLabel,
          refType: "SWP",
          refId: swp.id,
          includeRestore: true,
          details: `removed ${swp.id} (${formatINR(swp.amount_paise)} ${swp.from_method} -> ${swp.to_method}, ${swp.event_tag})`,
        }),
      ])
    );
    return true;
  }

  // Budget Adjustment Undo (Card Delete + Audit Log Restore)
  if (data.startsWith(CB.ADJ_UNDO)) {
    const adjId = data.slice(CB.ADJ_UNDO.length);
    const adj = await ledger.getBudgetAdjustment(adjId);
    if (!adj || adj.is_active === 0) {
      await tg.answerCallbackQuery(cq.id, "Already reverted.", true);
      return true;
    }
    await ledger.toggleBudgetAdjustment(adj, false);
    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Reverted · ${escapeHTML(adj.id)}</i>`);
    const mirror = await mirrors.getByEventId(adj.event_id);
    if (mirror && adj.mirror_message_id) {
      await deleteOrRedactMirroredCard({
        tg,
        mirror,
        mirrorMessageId: adj.mirror_message_id,
        fallbackHtml: `<i>Reverted · ${escapeHTML(adj.id)}</i>`,
      });
    }
    await tg.answerCallbackQuery(cq.id, "Budget change reverted (Restore in Audit Log)");
    ctx.waitUntil(
      Promise.all([
        refreshEventPinnedDashboards(env, tg, ws, adj.event_id),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "BUDGET_UNDO",
          actorUserId: actor.id,
          actorLabel,
          refType: "ADJ",
          refId: adj.id,
          includeRestore: true,
          details: `reverted ${adj.id} (${formatINR(adj.actual_delta_paise)}, ${adj.event_tag})`,
        }),
      ])
    );
    return true;
  }

  // Restore DEP / SWP / ADJ from Audit Log card
  if (data.startsWith(CB.DEP_RESTORE) || data.startsWith(CB.SWP_RESTORE) || data.startsWith(CB.ADJ_RESTORE)) {
    const refId = data.slice(6); // 'dp:re:' | 'sw:re:' | 'aj:re:' are all 6 chars
    const ok = await restoreEntityById({ env, tg, ws, actor, actorLabel, refId });
    if (ok) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `${escapeHTML(msg.text || `Restored ${refId}`)}\n<i>Restored by ${escapeHTML(actorLabel)}</i>`,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Restored");
    } else {
      await tg.answerCallbackQuery(cq.id, "Already active or unavailable.", true);
    }
    return true;
  }

  return false;
}
