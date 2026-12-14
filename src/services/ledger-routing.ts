// Shared Long-Term Ledger Routing & Budget Helpers
// Keeps solo-topic slip mirroring duplicate-free across saved slip re-routing,
// guided entry saves, and direct /ledger entries.

import { LedgerRepo, TxRecord } from "../db/ledger";
import { parseRupeesToPaise } from "../domain/money";
import { TelegramClient } from "./telegram";
import { PersonalTrackerRecord, WorkspaceConfig } from "../types/domain";
import { Env } from "../types/env";
import { renderPersonalExpenseSlip } from "../ui/cards";
import { buildMessageLink, escapeHTML } from "../ui/html";
import { personalSlipKeyboard } from "../ui/keyboards";

export function parseLedgerBudgetInput(
  raw: string,
  currentBudgetPaise: number
): { ok: true; nextBudgetPaise: number } | { ok: false } {
  const cleaned = raw.trim().toLowerCase().replace(/^₹\s*/, "");
  if (!cleaned) return { ok: false };
  if (cleaned === "0" || cleaned === "off" || cleaned === "none" || cleaned === "clear" || cleaned === "remove") {
    return { ok: true, nextBudgetPaise: 0 };
  }
  if (cleaned.startsWith("+") || cleaned.startsWith("-")) {
    const sign = cleaned.startsWith("-") ? -1 : 1;
    const delta = parseRupeesToPaise(cleaned.slice(1).trim());
    if (delta <= 0) return { ok: false };
    return { ok: true, nextBudgetPaise: Math.max(0, currentBudgetPaise + sign * delta) };
  }
  const abs = parseRupeesToPaise(cleaned);
  if (abs <= 0) return { ok: false };
  return { ok: true, nextBudgetPaise: abs };
}

export async function syncPersonalTxTopicMirror(params: {
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
  tx: TxRecord;
  targetTracker: PersonalTrackerRecord | null;
  previousMirrorMessageId?: number | null;
}): Promise<number | null> {
  const { env, tg, ws, tx, targetTracker, previousMirrorMessageId } = params;
  const ledger = new LedgerRepo(env.DB);
  const oldMirrorId = previousMirrorMessageId !== undefined ? previousMirrorMessageId : tx.mirror_message_id;

  // 1. Clean up any previously posted topic copy before mirroring to a new topic or unlinking
  if (oldMirrorId && ws.supergroup_id) {
    await tg
      .deleteOrRedact(
        ws.supergroup_id,
        oldMirrorId,
        `<i>Moved · ${escapeHTML(tx.id)}</i>`
      )
      .catch(() => undefined);
  }

  // 2. If target ledger has a solo topic and the original slip is NOT already inside that exact topic, post a live slip copy
  const alreadyInTargetTopic =
    Boolean(targetTracker?.thread_id && ws.supergroup_id) &&
    String(tx.source_chat_id ?? "") === ws.supergroup_id &&
    Number(tx.source_thread_id ?? 0) === targetTracker!.thread_id;

  if (targetTracker?.thread_id && ws.supergroup_id && !alreadyInTargetTopic) {
    const ownerReceiptUrl =
      tx.receipt_topic_msg_id && ws.supergroup_id
        ? buildMessageLink(ws.supergroup_id, tx.receipt_topic_msg_id)
        : null;

    const alreadyPaid = Number(tx.already_paid ?? 0) === 1;
    const sent = await tg.sendMessage({
      chat_id: ws.supergroup_id,
      message_thread_id: targetTracker.thread_id,
      text: renderPersonalExpenseSlip({
        txId: tx.id,
        amountPaise: tx.amount_paise,
        category: tx.category,
        description: tx.description,
        paymentMethod: tx.payment_method,
        expenseDate: tx.expense_date,
        hasReceipt: Boolean(tx.receipt_file_id),
        trackerTag: targetTracker.tag,
        alreadyPaid,
      }),
      reply_markup: personalSlipKeyboard(
        tx.id,
        tx.payment_method,
        ownerReceiptUrl,
        targetTracker.tag,
        alreadyPaid
      ),
      silent: true,
    });

    const newMirrorId = sent.ok && sent.result?.message_id ? sent.result.message_id : null;
    await ledger.setMirrorMessageId(tx.id, newMirrorId);
    return newMirrorId;
  }

  // 3. Otherwise clear mirror_message_id cleanly
  if (oldMirrorId) {
    await ledger.setMirrorMessageId(tx.id, null);
  }
  return null;
}
