import { CONFIRM_TTL_SECONDS, SHORTFALL_TTL_SECONDS } from "../../config/constants";
import { formatINR, parseRupeesToPaise } from "../../domain/money";
import { logAuditEvent } from "../../services/audit";
import { sendToEventGroupWithRecovery } from "../../services/mirror";
import { TelegramClient } from "../../services/telegram";
import { KittyMethod } from "../../types/domain";
import {
  renderCapConfirmCard,
  renderDepositCard,
  renderKittySwapCard,
  renderPoolStatusCard,
  renderSwapShortfallCard,
} from "../../ui/cards";
import { escapeHTML } from "../../ui/html";
import {
  confirmKeyboard,
  depositOwnerKeyboard,
  poolStatusKeyboard,
  swapOwnerKeyboard,
  swapShortfallKeyboard,
} from "../../ui/keyboards";
import { OwnerCommandContext } from "./context";

export async function handlePoolAndBudgetCommands(c: OwnerCommandContext): Promise<Response | null> {
  const { msg, cmd, args, threadId, env, tg, ctx, ws, actor, actorLabel, repos } = c;
  const { actions, events, ledger, mirrors } = repos;

  // Event-scoped /budget 20000 | /budget +5000 | /budget -2000
  if (cmd === "/budget") {
    const activeEvt = threadId ? await events.getByThreadId(threadId) : null;
    if (!activeEvt) return null;

    const raw = (args[0] || "").trim();
    const isPlus = raw.startsWith("+");
    const isMinus = raw.startsWith("-");
    const magnitude = parseRupeesToPaise(isPlus || isMinus ? raw.slice(1) : raw);
    if (args.length !== 1 || magnitude <= 0) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Syntax: <code>/budget 20000</code>, <code>/budget +5000</code>, or <code>/budget -2000</code>`,
      });
    }

    const targetBudget = isPlus
      ? activeEvt.target_budget_paise + magnitude
      : isMinus
        ? Math.max(0, activeEvt.target_budget_paise - magnitude)
        : magnitude;

    const token = await actions.stagePendingAction({
      prefix: "ACT",
      actionType: "CAP",
      actorTelegramId: msg.from!.id,
      ttlSeconds: CONFIRM_TTL_SECONDS,
      payload: { eventId: activeEvt.id, eventTag: activeEvt.tag, targetCap: targetBudget },
    });

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderCapConfirmCard(activeEvt.tag, activeEvt.target_budget_paise, targetBudget),
      reply_markup: confirmKeyboard(token, "Confirm Budget Change"),
    });
  }

  // /deposit [member] <amount> [cash|upi]
  if (cmd === "/deposit") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Use <code>/deposit Jo 5000 [cash|upi]</code> or <code>/deposit 5000</code> inside an active <code>#Event</code> topic.`,
      });
    }

    let method: KittyMethod = "UPI";
    const filteredArgs = args.filter((a) => {
      const low = a.toLowerCase();
      if (low === "cash") {
        method = "CASH";
        return false;
      }
      if (low === "upi") {
        method = "UPI";
        return false;
      }
      return true;
    });

    let depositor = await events.ensureUserParticipant(evt.id, actor);
    let amountPaise = 0;

    if (filteredArgs.length === 1) {
      amountPaise = parseRupeesToPaise(filteredArgs[0]);
    } else if (filteredArgs.length >= 2) {
      const firstAmt = parseRupeesToPaise(filteredArgs[0]);
      const secondAmt = parseRupeesToPaise(filteredArgs[1]);
      if (secondAmt > 0) {
        const found = await events.findParticipantByAliasOrName(evt.id, filteredArgs[0]);
        if (!found) {
          return TelegramClient.webhookResponse("sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: threadId,
            text: `Member <code>${escapeHTML(filteredArgs[0])}</code> not found. Add them first with <code>/member add ${escapeHTML(filteredArgs[0])}</code>.`,
          });
        }
        depositor = found;
        amountPaise = secondAmt;
      } else if (firstAmt > 0) {
        const found = await events.findParticipantByAliasOrName(evt.id, filteredArgs[1]);
        if (found) depositor = found;
        amountPaise = firstAmt;
      }
    }

    if (amountPaise <= 0) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Syntax: <code>/deposit Jo 5000 [cash|upi]</code> or <code>/deposit 5000 cash</code>`,
      });
    }

    const depId = await ledger.recordDeposit(evt.id, depositor.id, method, amountPaise);
    const summary = await ledger.getPoolSummary(evt.id);

    const cardText = renderDepositCard({
      depId,
      eventTag: evt.tag,
      depositorLabel: depositor.display_name,
      custodianName: summary?.custodianName || actorLabel,
      paymentMethod: method,
      amountPaise,
      upiLeft: summary?.upiLeft ?? 0,
      cashLeft: summary?.cashLeft ?? 0,
    });

    const sent = await tg.sendMessage({
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: cardText,
      reply_markup: depositOwnerKeyboard(depId, method),
      silent: true,
    });

    const mirror = await mirrors.getByEventId(evt.id);
    ctx.waitUntil(
      (async () => {
        let mirrorMsgId: number | null = null;
        if (mirror) {
          const mSent = await sendToEventGroupWithRecovery({
            env,
            tg,
            ws,
            mirror,
            text: cardText,
            silent: true,
          });
          if (mSent.ok && mSent.result?.message_id) mirrorMsgId = mSent.result.message_id;
        }
        await ledger.setDepositMessages(depId, sent.result?.message_id ?? null, mirrorMsgId);
        await logAuditEvent({
          env,
          tg,
          ws,
          action: "DEPOSIT",
          actorUserId: actor.id,
          actorLabel,
          refType: "DEP",
          refId: depId,
          details: `recorded ${depId} (${formatINR(amountPaise)} ${method} from ${depositor.display_name} in ${evt.tag})`,
        });
      })()
    );

    return new Response("OK");
  }

  // /pool (status OR /pool swap|atm|bank) and /status
  if (cmd === "/pool" || cmd === "/status") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Use <code>/pool</code>, <code>/pool swap 3000 upi cash</code>, or <code>/pool atm 3000</code> inside an active <code>#Event</code> topic.`,
      });
    }

    if (cmd === "/pool" && args.length > 0) {
      const sub = args[0].toLowerCase();
      let fromMethod: KittyMethod | null = null;
      let toMethod: KittyMethod | null = null;
      let amountPaise = 0;

      if (sub === "atm") {
        fromMethod = "UPI";
        toMethod = "CASH";
        amountPaise = args[1] ? parseRupeesToPaise(args[1]) : 0;
      } else if (sub === "bank") {
        fromMethod = "CASH";
        toMethod = "UPI";
        amountPaise = args[1] ? parseRupeesToPaise(args[1]) : 0;
      } else if (sub === "swap" && args.length >= 4) {
        amountPaise = parseRupeesToPaise(args[1]);
        const f = args[2].toUpperCase();
        const t = args[3].toUpperCase();
        if ((f === "UPI" || f === "CASH") && (t === "UPI" || t === "CASH") && f !== t) {
          fromMethod = f;
          toMethod = t;
        }
      }

      if (!fromMethod || !toMethod || amountPaise <= 0) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: [
            `<b>Pool Bucket Swap</b>`,
            `• <code>/pool atm 3000</code> — Move ₹3,000 from UPI → Cash`,
            `• <code>/pool bank 2000</code> — Move ₹2,000 from Cash → UPI`,
            `• <code>/pool swap 3000 upi cash</code>`,
          ].join("\n"),
        });
      }

      const swapId = await ledger.recordKittySwap(evt.id, fromMethod, toMethod, amountPaise);
      const summary = await ledger.getPoolSummary(evt.id);
      const upiLeft = summary?.upiLeft ?? 0;
      const cashLeft = summary?.cashLeft ?? 0;

      const cardText = renderKittySwapCard({
        swapId,
        eventTag: evt.tag,
        fromMethod,
        toMethod,
        amountPaise,
        upiLeft,
        cashLeft,
      });

      const sent = await tg.sendMessage({
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: cardText,
        reply_markup: swapOwnerKeyboard(swapId),
        silent: true,
      });

      const mirror = await mirrors.getByEventId(evt.id);
      ctx.waitUntil(
        (async () => {
          let mirrorMsgId: number | null = null;
          if (mirror) {
            const mSent = await sendToEventGroupWithRecovery({ env, tg, ws, mirror, text: cardText, silent: true });
            if (mSent.ok && mSent.result?.message_id) mirrorMsgId = mSent.result.message_id;
          }
          await ledger.setSwapMessages(swapId, sent.result?.message_id ?? null, mirrorMsgId);

          const bucketAfter = fromMethod === "UPI" ? upiLeft : cashLeft;
          if (bucketAfter < 0 && ws.supergroup_id) {
            const deficitPaise = Math.abs(bucketAfter);
            const sfToken = await actions.stagePendingAction({
              prefix: "ACT",
              actionType: "SHORTFALL",
              actorTelegramId: msg.from!.id,
              ttlSeconds: SHORTFALL_TTL_SECONDS,
              payload: {
                kind: "SWAP",
                eventId: evt.id,
                method: fromMethod,
                deficitPaise,
              },
            });
            await tg.sendMessage({
              chat_id: ws.supergroup_id,
              message_thread_id: evt.thread_id,
              text: renderSwapShortfallCard({
                fromMethod: fromMethod!,
                toMethod: toMethod!,
                amountPaise,
                deficitPaise,
              }),
              reply_markup: swapShortfallKeyboard(sfToken, deficitPaise, fromMethod!),
              silent: false,
            });
          }

          await logAuditEvent({
            env,
            tg,
            ws,
            action: "POOL_SWAP",
            actorUserId: actor.id,
            actorLabel,
            refType: "SWP",
            refId: swapId,
            details: `swapped ${formatINR(amountPaise)} ${fromMethod} -> ${toMethod} in ${evt.tag}`,
          });
        })()
      );

      return new Response("OK");
    }

    const summary = await ledger.getPoolSummary(evt.id);
    if (!summary) return new Response("OK");
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderPoolStatusCard(summary),
      reply_markup: poolStatusKeyboard(evt.id, true),
    });
  }

  return null;
}
