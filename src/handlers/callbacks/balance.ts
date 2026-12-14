import { CB } from "../../config/constants";
import { BalanceRepo } from "../../db/balance";
import { BudgetsRepo } from "../../db/budgets";
import { LedgerRepo } from "../../db/ledger";
import { formatINR } from "../../domain/money";
import { logAuditEvent } from "../../services/audit";
import { refreshPinnedDashboard } from "../../services/dashboard";
import { TelegramClient } from "../../services/telegram";
import { UserRecord, WorkspaceConfig } from "../../types/domain";
import { Env } from "../../types/env";
import { TelegramCallbackQuery } from "../../types/telegram";
import { renderBalanceAddedCard } from "../../ui/cards";
import { escapeHTML } from "../../ui/html";
import { balanceAddedKeyboard } from "../../ui/keyboards";
import { restoreEntityById } from "./tx";

export async function handleBalanceCallbacks(params: {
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

  const isBalCallback =
    data.startsWith(CB.BAL_METHOD) ||
    data.startsWith(CB.BAL_UNDO) ||
    data.startsWith(CB.BAL_RESTORE);

  if (!isBalCallback) return false;
  if (!ownerActor || !msg) {
    await tg.answerCallbackQuery(cq.id, "Owner only.", true);
    return true;
  }

  const balance = new BalanceRepo(env.DB);
  const budgets = new BudgetsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);

  // Cycle Payment Method (UPI -> CASH -> CARD -> UPI)
  if (data.startsWith(CB.BAL_METHOD)) {
    const creditId = data.slice(CB.BAL_METHOD.length);
    const updated = await balance.cyclePaymentMethod(creditId);
    if (!updated) {
      await tg.answerCallbackQuery(cq.id, "Balance record not found or already removed.", true);
      return true;
    }

    const [monthly, overview] = await Promise.all([
      budgets.getMonthlyBudget(updated.year_month),
      ledger.getOwnerMonthOverview(actor.id, updated.year_month),
    ]);
    const totalSpent = overview.personalPaise + overview.tripSharePaise;
    const deductedSpent = Math.max(0, totalSpent - overview.alreadyPaidPaise);
    const remainingPaise = monthly.pocket_paise - deductedSpent;

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderBalanceAddedCard({
        credit: updated,
        pocketPaise: monthly.pocket_paise,
        remainingPaise,
      }),
      reply_markup: balanceAddedKeyboard(updated.id, updated.payment_method),
    });
    await tg.answerCallbackQuery(cq.id, `Method: ${updated.payment_method}`);
    return true;
  }

  // Undo Balance Credit (voids credit, deducts from Monthly Pocket, posts sounded Audit Log with Restore)
  if (data.startsWith(CB.BAL_UNDO)) {
    const creditId = data.slice(CB.BAL_UNDO.length);
    const voided = await balance.voidCredit(creditId);
    if (!voided) {
      await tg.answerCallbackQuery(cq.id, "Already removed.", true);
      return true;
    }

    const { credit, monthly } = voided;
    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Removed · ${escapeHTML(credit.id)}</i>`);
    await tg.answerCallbackQuery(cq.id, "Removed (Restore in Audit Log)");

    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "BAL_UNDO",
          actorUserId: actor.id,
          actorLabel,
          refType: "BAL",
          refId: credit.id,
          includeRestore: true,
          details: `removed ${credit.id} (+${formatINR(credit.amount_paise)}, "${credit.note}") -> pocket ${formatINR(monthly.pocket_paise)}`,
        }),
      ])
    );
    return true;
  }

  // Restore Balance Credit from Audit Log
  if (data.startsWith(CB.BAL_RESTORE)) {
    const creditId = data.slice(CB.BAL_RESTORE.length);
    const ok = await restoreEntityById({ env, tg, ws, actor, actorLabel, refId: creditId });
    if (ok) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `${escapeHTML(msg.text || `Restored ${creditId}`)}\n<i>Restored by ${escapeHTML(actorLabel)}</i>`,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Balance credit restored");
    } else {
      await tg.answerCallbackQuery(cq.id, "Already active or not found.", true);
    }
    return true;
  }

  return false;
}
