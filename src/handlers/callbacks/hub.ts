// Home Hub, Balances Sub-Menu, and Interactive Prompt Reply Handler
// Lets the owner manage Monthly Balance, Pocket Money top-ups, optional budgets,
// IOUs, and manual reminders seamlessly with buttons + single-line replies.

import { normalizeCategory } from "../../config/categories";
import { CB, LEDGER_PROMPT_TTL_SECONDS, UNDO_TTL_SECONDS } from "../../config/constants";
import { ActionsRepo } from "../../db/actions";
import { BalanceRepo } from "../../db/balance";
import { BudgetsRepo } from "../../db/budgets";
import { IousRepo } from "../../db/ious";
import { LedgerRepo } from "../../db/ledger";
import { RemindersRepo } from "../../db/reminders";
import { UsersRepo } from "../../db/users";
import { parseAddBalanceCommand, parsePocketArg } from "../../domain/balance-parser";
import { parseLentCommand } from "../../domain/iou-parser";
import { displayHandle, formatINR, parseRupeesToPaise } from "../../domain/money";
import { logAuditEvent } from "../../services/audit";
import { buildStartHomeSnapshot, refreshPinnedDashboard } from "../../services/dashboard";
import { TelegramClient } from "../../services/telegram";
import {
  EventMirrorRecord,
  PendingActionRecord,
  UserRecord,
  WorkspaceConfig,
} from "../../types/domain";
import { Env } from "../../types/env";
import { TelegramCallbackQuery, TelegramMessage } from "../../types/telegram";
import {
  renderBalanceAddedCard,
  renderBalancesHubCard,
  renderBudgetUpdatedCard,
  renderInteractivePromptCard,
  renderIouRecordedCard,
  renderManualReminderCard,
  renderStartCard,
} from "../../ui/cards";
import { istDateString, istYearMonth } from "../../ui/html";
import {
  balanceAddedKeyboard,
  balancesHubKeyboard,
  budgetUndoKeyboard,
  helpQuickKeyboard,
  iouRecordedKeyboard,
  manualReminderKeyboard,
  promptCancelKeyboard,
  startActiveKeyboard,
} from "../../ui/keyboards";

type BalancePromptKind = "POCKET" | "CREDIT" | "BUDGET" | "CAT_BUDGET";

interface HubPromptPayload {
  kind?: BalancePromptKind;
  chatId: string;
  threadId: number;
  promptMessageId: number | null;
}

function isPinnedDashboardCard(msg: TelegramMessage, ws: WorkspaceConfig): boolean {
  if (msg.message_id === ws.dashboard_message_id || msg.message_id === ws.dm_dashboard_message_id) {
    return true;
  }
  const text = msg.text || "";
  return text.includes("Live Dashboard") || text.includes("Left to Spend");
}

export async function buildBalancesHubCardText(env: Env, ownerUserId: number): Promise<string> {
  const ym = istYearMonth();
  const budgets = new BudgetsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);
  const balance = new BalanceRepo(env.DB);

  const [monthly, catCaps, overview, topups] = await Promise.all([
    budgets.getMonthlyBudget(ym),
    budgets.listCategoryBudgets(ym),
    ledger.getOwnerMonthOverview(ownerUserId, ym),
    balance.getMonthTopupSummary(ym).catch(() => ({ totalPaise: 0, count: 0 })),
  ]);

  return renderBalancesHubCard({
    yearMonth: ym,
    pocketPaise: monthly.pocket_paise,
    spendCapPaise: monthly.spend_cap_paise,
    totalSpentPaise: overview.personalPaise + overview.tripSharePaise,
    alreadyPaidPaise: overview.alreadyPaidPaise,
    topupsPaise: topups.totalPaise,
    topupsCount: topups.count,
    categoryCaps: catCaps.map((c) => ({ category: c.category, cap_paise: c.cap_paise })),
  });
}

async function launchInteractivePrompt(params: {
  env: Env;
  tg: TelegramClient;
  msg: TelegramMessage;
  actorTelegramId: number;
  actionType: "BAL_PROMPT" | "IOU_LENT_PROMPT" | "REM_MANUAL_PROMPT";
  kind?: BalancePromptKind;
  cardText: string;
}): Promise<void> {
  const { env, tg, msg, actorTelegramId, actionType, kind, cardText } = params;
  const actions = new ActionsRepo(env.DB);
  const chatId = String(msg.chat.id);
  const slotThreadId = msg.message_thread_id ?? 0;

  await actions.clearPromptsForSlot(chatId, slotThreadId, actorTelegramId);

  const sent = await tg.sendMessage({
    chat_id: msg.chat.id,
    message_thread_id: msg.message_thread_id,
    text: cardText,
    silent: true,
  });
  const promptMessageId = sent.ok && sent.result?.message_id ? sent.result.message_id : null;

  const token = await actions.stagePendingAction({
    actionType,
    actorTelegramId,
    payload: {
      kind,
      chatId,
      threadId: slotThreadId,
      promptMessageId,
    } satisfies HubPromptPayload,
    ttlSeconds: LEDGER_PROMPT_TTL_SECONDS,
  });

  if (promptMessageId) {
    await tg.safeEditReplyMarkup({
      chat_id: msg.chat.id,
      message_id: promptMessageId,
      reply_markup: promptCancelKeyboard(token),
    });
  }
}

export async function handleHubCallbacks(params: {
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
  const { cq, data, env, tg, ws, actor, ownerActor } = params;
  const isHubCallback =
    data === CB.NAV_HOME ||
    data === CB.BAL_HUB ||
    data === CB.BAL_SET_POCKET ||
    data === CB.BAL_ADD_CREDIT ||
    data === CB.BAL_SET_BUDGET ||
    data === CB.BAL_SET_CAT ||
    data === CB.IOU_NEW ||
    data === CB.REM_NEW_MANUAL ||
    data.startsWith(CB.PROMPT_CANCEL);

  if (!isHubCallback) return false;
  if (!ownerActor) {
    await tg.answerCallbackQuery(cq.id, "Owner only.", true);
    return true;
  }

  const msg = cq.message;
  if (!msg) {
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 1. ← Home (opens enriched /start snapshot in place, or fresh if tapped from pinned card)
  if (data === CB.NAV_HOME) {
    const configured = Boolean(ws.supergroup_id);
    const snapshot = configured
      ? await buildStartHomeSnapshot(env, actor.id).catch(() => undefined)
      : undefined;
    const text = renderStartCard(configured, snapshot);
    const markup = configured
      ? startActiveKeyboard(
          snapshot
            ? {
                activeEventsCount: snapshot.activeEventsCount,
                ledgersCount: snapshot.activeLedgersCount,
                owedOpenCount: snapshot.owedOpenCount,
              }
            : undefined
        )
      : helpQuickKeyboard();

    if (isPinnedDashboardCard(msg, ws)) {
      await tg.sendMessage({
        chat_id: msg.chat.id,
        message_thread_id: msg.message_thread_id,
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

  // 2. Balances Hub
  if (data === CB.BAL_HUB) {
    const text = await buildBalancesHubCardText(env, actor.id);
    const markup = balancesHubKeyboard();
    if (isPinnedDashboardCard(msg, ws)) {
      await tg.sendMessage({
        chat_id: msg.chat.id,
        message_thread_id: msg.message_thread_id,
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

  // 3. Set Monthly Balance Prompt
  if (data === CB.BAL_SET_POCKET) {
    await launchInteractivePrompt({
      env,
      tg,
      msg,
      actorTelegramId: cq.from.id,
      actionType: "BAL_PROMPT",
      kind: "POCKET",
      cardText: renderInteractivePromptCard({
        title: "💰 Set Monthly Balance",
        prompt: "Send your Monthly Balance, or use + / - to adjust your current balance:",
        examples: ["25000", "+5000", "-2000"],
      }),
    });
    await tg.answerCallbackQuery(cq.id, "Send monthly balance");
    return true;
  }

  // 4. Add Pocket Money Prompt
  if (data === CB.BAL_ADD_CREDIT) {
    await launchInteractivePrompt({
      env,
      tg,
      msg,
      actorTelegramId: cq.from.id,
      actionType: "BAL_PROMPT",
      kind: "CREDIT",
      cardText: renderInteractivePromptCard({
        title: "💰 Add Pocket Money",
        prompt: "Send pocket money amount, optional note, and optional method (upi/cash/card):",
        examples: ["2000 pocket money cash", "5000 allowance upi", "1500"],
      }),
    });
    await tg.answerCallbackQuery(cq.id, "Send pocket money details");
    return true;
  }

  // 5. Set Monthly Budget Prompt
  if (data === CB.BAL_SET_BUDGET) {
    await launchInteractivePrompt({
      env,
      tg,
      msg,
      actorTelegramId: cq.from.id,
      actionType: "BAL_PROMPT",
      kind: "BUDGET",
      cardText: renderInteractivePromptCard({
        title: "💰 Set Monthly Spend Budget",
        prompt: "Send your monthly spend cap:",
        examples: ["18000", "25k"],
      }),
    });
    await tg.answerCallbackQuery(cq.id, "Send monthly budget");
    return true;
  }

  // 6. Set Category Budget Prompt
  if (data === CB.BAL_SET_CAT) {
    await launchInteractivePrompt({
      env,
      tg,
      msg,
      actorTelegramId: cq.from.id,
      actionType: "BAL_PROMPT",
      kind: "CAT_BUDGET",
      cardText: renderInteractivePromptCard({
        title: "💰 Set Category Budget",
        prompt: "Send a category name followed by the monthly cap:",
        examples: ["food 6000", "travel 4000", "groceries 5k"],
      }),
    });
    await tg.answerCallbackQuery(cq.id, "Send category and amount");
    return true;
  }

  // 7. Record Lent (IOU) Prompt
  if (data === CB.IOU_NEW) {
    await launchInteractivePrompt({
      env,
      tg,
      msg,
      actorTelegramId: cq.from.id,
      actionType: "IOU_LENT_PROMPT",
      cardText: renderInteractivePromptCard({
        title: "💸 Record Money Lent",
        prompt: "Send the person's name, amount, and optional reason:",
        examples: ["Rahul 500 lunch", "Jo 1.2k movie tickets upi", "Anil 300"],
      }),
    });
    await tg.answerCallbackQuery(cq.id, "Send person and amount");
    return true;
  }

  // 8. Manual Reminder Prompt
  if (data === CB.REM_NEW_MANUAL) {
    await launchInteractivePrompt({
      env,
      tg,
      msg,
      actorTelegramId: cq.from.id,
      actionType: "REM_MANUAL_PROMPT",
      cardText: renderInteractivePromptCard({
        title: "🔔 New Manual Reminder",
        prompt: "Send an optional amount and your reminder note:",
        examples: ["1200 electricity bill", "collect 500 from Jo", "renew metro pass"],
      }),
    });
    await tg.answerCallbackQuery(cq.id, "Send reminder text");
    return true;
  }

  // 9. Cancel Active Interactive Prompt
  if (data.startsWith(CB.PROMPT_CANCEL)) {
    const token = data.slice(CB.PROMPT_CANCEL.length);
    await new ActionsRepo(env.DB).deletePendingAction(token);
    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Cancelled.</i>`);
    await tg.answerCallbackQuery(cq.id, "Cancelled");
    return true;
  }

  return false;
}

export async function handleHubPromptTextReply(params: {
  msg: TelegramMessage;
  prompt: PendingActionRecord;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
}): Promise<Response> {
  const { msg, prompt, env, tg, ctx, ws } = params;
  const text = (msg.text || "").trim();
  const actions = new ActionsRepo(env.DB);
  const users = new UsersRepo(env.DB);
  const actor = await users.syncUser(msg.from!);
  const actorLabel = displayHandle(actor.username, actor.first_name);
  const threadId = msg.message_thread_id;
  const payload = JSON.parse(prompt.payload_json) as HubPromptPayload;

  if (text.toLowerCase() === "cancel") {
    await actions.deletePendingAction(prompt.token);
    if (payload.promptMessageId) {
      await tg
        .deleteOrRedact(msg.chat.id, payload.promptMessageId, `<i>Cancelled.</i>`)
        .catch(() => undefined);
    }
    return new Response("OK");
  }

  const editOrSendResult = async (
    cardText: string,
    replyMarkup?: ReturnType<typeof budgetUndoKeyboard>
  ): Promise<number | null> => {
    if (payload.promptMessageId) {
      const edited = await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: payload.promptMessageId,
        text: cardText,
        reply_markup: replyMarkup,
      });
      if (edited.ok) return payload.promptMessageId;
    }
    const sent = await tg.sendMessage({
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: cardText,
      reply_markup: replyMarkup,
      silent: true,
    });
    return sent.ok && sent.result?.message_id ? sent.result.message_id : null;
  };

  // A. Balance / Budget prompts
  if (prompt.action_type === "BAL_PROMPT") {
    const budgets = new BudgetsRepo(env.DB);
    const balance = new BalanceRepo(env.DB);
    const ledger = new LedgerRepo(env.DB);
    const ym = istYearMonth();

    if (payload.kind === "POCKET") {
      const parsed = parsePocketArg(text.split(/\s+/)[0] || "");
      if (!parsed) {
        if (payload.promptMessageId) {
          await tg.safeEditMessageText({
            chat_id: msg.chat.id,
            message_id: payload.promptMessageId,
            text: renderInteractivePromptCard({
              title: "💰 Set Monthly Balance",
              prompt: "Send your Monthly Balance, or use + / - to adjust:",
              examples: ["25000", "+5000", "-2000"],
              errorHint: "Please enter a valid amount.",
            }),
            reply_markup: promptCancelKeyboard(prompt.token),
          });
        }
        return new Response("OK");
      }

      const consumed = await actions.consumePendingAction(prompt.token, msg.from!.id);
      if (!consumed) return new Response("OK");

      const prev = await budgets.getMonthlyBudget(ym);
      let updated = prev;
      let deltaNote: string | undefined;
      if (parsed.mode === "ADD") {
        updated = await budgets.adjustPocket(ym, parsed.amountPaise);
        deltaNote = `Added +${formatINR(parsed.amountPaise)} to Monthly Balance`;
      } else if (parsed.mode === "SUB") {
        updated = await budgets.adjustPocket(ym, -parsed.amountPaise);
        deltaNote = `Subtracted -${formatINR(parsed.amountPaise)} from Monthly Balance`;
      } else {
        updated = await budgets.setPocket(ym, parsed.amountPaise);
      }

      const undoToken = await actions.stagePendingAction({
        actionType: "UNDO_BUDGET",
        actorTelegramId: actor.telegram_id,
        payload: {
          kind: "MONTHLY",
          yearMonth: ym,
          prevPocketPaise: prev.pocket_paise,
          prevSpendCapPaise: prev.spend_cap_paise,
          label: "Monthly Balance",
        },
        ttlSeconds: UNDO_TTL_SECONDS,
      });

      await editOrSendResult(
        renderBudgetUpdatedCard({
          yearMonth: ym,
          pocketPaise: updated.pocket_paise,
          spendCapPaise: updated.spend_cap_paise,
          deltaNote,
        }),
        budgetUndoKeyboard(undoToken)
      );

      ctx.waitUntil(
        Promise.all([
          refreshPinnedDashboard(env, tg, ws),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "POCKET_CHANGE",
            actorUserId: actor.id,
            actorLabel,
            details: `updated ${ym} monthly balance (${formatINR(prev.pocket_paise)} -> ${formatINR(updated.pocket_paise)})`,
            undoAction: { code: "ACT", ref: undoToken },
          }),
        ])
      );
      return new Response("OK");
    }

    if (payload.kind === "CREDIT") {
      const parsed = parseAddBalanceCommand(text, "Pocket Money");
      if (!parsed) {
        if (payload.promptMessageId) {
          await tg.safeEditMessageText({
            chat_id: msg.chat.id,
            message_id: payload.promptMessageId,
            text: renderInteractivePromptCard({
              title: "💰 Add Pocket Money",
              prompt: "Send pocket money amount, optional note, and optional method:",
              examples: ["2000 pocket money cash", "5000 allowance upi", "1500"],
              errorHint: "Please include a valid amount.",
            }),
            reply_markup: promptCancelKeyboard(prompt.token),
          });
        }
        return new Response("OK");
      }

      const consumed = await actions.consumePendingAction(prompt.token, msg.from!.id);
      if (!consumed) return new Response("OK");

      const { credit, monthly } = await balance.create({
        yearMonth: ym,
        amountPaise: parsed.amountPaise,
        paymentMethod: parsed.paymentMethod,
        note: parsed.note,
        creditDate: istDateString(0),
      });
      const overview = await ledger.getOwnerMonthOverview(actor.id, ym);
      const totalSpent = overview.personalPaise + overview.tripSharePaise;
      const deductedSpent = Math.max(0, totalSpent - overview.alreadyPaidPaise);
      const remainingPaise = monthly.pocket_paise - deductedSpent;

      const cardMsgId = await editOrSendResult(
        renderBalanceAddedCard({
          credit,
          pocketPaise: monthly.pocket_paise,
          remainingPaise,
        }),
        balanceAddedKeyboard(credit.id, credit.payment_method)
      );

      ctx.waitUntil(
        Promise.all([
          cardMsgId ? balance.setMessages(credit.id, String(msg.chat.id), cardMsgId) : Promise.resolve(),
          refreshPinnedDashboard(env, tg, ws),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "BAL_ADD",
            actorUserId: actor.id,
            actorLabel,
            refType: "BAL",
            refId: credit.id,
            details: `added ${formatINR(credit.amount_paise)} (${credit.payment_method}) "${credit.note}" -> monthly balance ${formatINR(monthly.pocket_paise)}`,
          }),
        ])
      );
      return new Response("OK");
    }

    if (payload.kind === "BUDGET") {
      const budgetAmt = parseRupeesToPaise(text.split(/\s+/)[0] || "");
      if (budgetAmt <= 0) {
        if (payload.promptMessageId) {
          await tg.safeEditMessageText({
            chat_id: msg.chat.id,
            message_id: payload.promptMessageId,
            text: renderInteractivePromptCard({
              title: "💰 Set Monthly Spend Budget",
              prompt: "Send your monthly spend cap:",
              examples: ["18000", "25k"],
              errorHint: "Please enter a valid positive amount.",
            }),
            reply_markup: promptCancelKeyboard(prompt.token),
          });
        }
        return new Response("OK");
      }

      const consumed = await actions.consumePendingAction(prompt.token, msg.from!.id);
      if (!consumed) return new Response("OK");

      const prev = await budgets.getMonthlyBudget(ym);
      const updated = await budgets.setSpendCap(ym, budgetAmt);
      const undoToken = await actions.stagePendingAction({
        actionType: "UNDO_BUDGET",
        actorTelegramId: actor.telegram_id,
        payload: {
          kind: "MONTHLY",
          yearMonth: ym,
          prevPocketPaise: prev.pocket_paise,
          prevSpendCapPaise: prev.spend_cap_paise,
          label: "Spend Budget",
        },
        ttlSeconds: UNDO_TTL_SECONDS,
      });

      await editOrSendResult(
        renderBudgetUpdatedCard({
          yearMonth: ym,
          pocketPaise: updated.pocket_paise,
          spendCapPaise: updated.spend_cap_paise,
        }),
        budgetUndoKeyboard(undoToken)
      );

      ctx.waitUntil(
        Promise.all([
          refreshPinnedDashboard(env, tg, ws),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "BUDGET_CHANGE",
            actorUserId: actor.id,
            actorLabel,
            details: `updated ${ym} spend budget (${formatINR(prev.spend_cap_paise)} -> ${formatINR(updated.spend_cap_paise)})`,
            undoAction: { code: "ACT", ref: undoToken },
          }),
        ])
      );
      return new Response("OK");
    }

    if (payload.kind === "CAT_BUDGET") {
      const parts = text.split(/\s+/).filter(Boolean);
      const cat = parts[0] ? normalizeCategory(parts[0]) : null;
      const budgetAmt = parts[1] ? parseRupeesToPaise(parts[1]) : 0;
      if (!cat || budgetAmt <= 0) {
        if (payload.promptMessageId) {
          await tg.safeEditMessageText({
            chat_id: msg.chat.id,
            message_id: payload.promptMessageId,
            text: renderInteractivePromptCard({
              title: "💰 Set Category Budget",
              prompt: "Send a category name followed by the monthly cap:",
              examples: ["food 6000", "travel 4000", "groceries 5k"],
              errorHint: "Use format: <category> <amount> (e.g. food 6000).",
            }),
            reply_markup: promptCancelKeyboard(prompt.token),
          });
        }
        return new Response("OK");
      }

      const consumed = await actions.consumePendingAction(prompt.token, msg.from!.id);
      if (!consumed) return new Response("OK");

      const prevCat = await budgets.getCategoryBudget(ym, cat);
      await budgets.setCategoryCap(ym, cat, budgetAmt);
      const monthly = await budgets.getMonthlyBudget(ym);
      const undoToken = await actions.stagePendingAction({
        actionType: "UNDO_BUDGET",
        actorTelegramId: actor.telegram_id,
        payload: {
          kind: "CATEGORY",
          yearMonth: ym,
          category: cat,
          prevCapPaise: prevCat ? prevCat.cap_paise : null,
        },
        ttlSeconds: UNDO_TTL_SECONDS,
      });

      await editOrSendResult(
        renderBudgetUpdatedCard({
          yearMonth: ym,
          pocketPaise: monthly.pocket_paise,
          spendCapPaise: monthly.spend_cap_paise,
          categoryUpdate: { category: cat, capPaise: budgetAmt },
        }),
        budgetUndoKeyboard(undoToken)
      );

      ctx.waitUntil(
        Promise.all([
          refreshPinnedDashboard(env, tg, ws),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "BUDGET_CHANGE",
            actorUserId: actor.id,
            actorLabel,
            details: `set ${ym} ${cat} category budget to ${formatINR(budgetAmt)}`,
            undoAction: { code: "ACT", ref: undoToken },
          }),
        ])
      );
      return new Response("OK");
    }
  }

  // B. Record Lent (IOU) prompt
  if (prompt.action_type === "IOU_LENT_PROMPT") {
    const parsed = parseLentCommand(text);
    if (!parsed) {
      if (payload.promptMessageId) {
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: payload.promptMessageId,
          text: renderInteractivePromptCard({
            title: "💸 Record Money Lent",
            prompt: "Send the person's name, amount, and optional reason:",
            examples: ["Rahul 500 lunch", "Jo 1.2k movie tickets upi", "Anil 300"],
            errorHint: "Please include both a person name and an amount.",
          }),
          reply_markup: promptCancelKeyboard(prompt.token),
        });
      }
      return new Response("OK");
    }

    const consumed = await actions.consumePendingAction(prompt.token, msg.from!.id);
    if (!consumed) return new Response("OK");

    const ious = new IousRepo(env.DB);
    const created = await ious.create({
      personLabel: parsed.personLabel,
      amountPaise: parsed.amountPaise,
      paymentMethod: parsed.paymentMethod,
      note: parsed.note,
      lentDate: istDateString(0),
    });

    const cardMsgId = await editOrSendResult(
      renderIouRecordedCard(created),
      iouRecordedKeyboard(created)
    );

    ctx.waitUntil(
      Promise.all([
        cardMsgId ? ious.setMessages(created.id, String(msg.chat.id), cardMsgId) : Promise.resolve(),
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "IOU_ADD",
          actorUserId: actor.id,
          actorLabel,
          refType: "IOU",
          refId: created.id,
          details: `lent ${formatINR(created.amount_paise)} to ${created.person_label} (${created.note})`,
        }),
      ])
    );
    return new Response("OK");
  }

  // C. Manual Reminder prompt
  if (prompt.action_type === "REM_MANUAL_PROMPT") {
    if (!text) return new Response("OK");
    const consumed = await actions.consumePendingAction(prompt.token, msg.from!.id);
    if (!consumed) return new Response("OK");

    const amtMatch = text.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?k?)/i);
    const amountPaise = amtMatch ? parseRupeesToPaise(amtMatch[1]) : 0;
    const title = text.replace(amtMatch ? amtMatch[0] : "", "").replace(/\s+/g, " ").trim() || "Pending Action";

    const reminders = new RemindersRepo(env.DB);
    const remId = await reminders.createReminder({ kind: "MANUAL", title, amountPaise });
    if (ws.supergroup_id && ws.topic_reminders) {
      await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: ws.topic_reminders,
        text: renderManualReminderCard({ title, amountPaise }),
        reply_markup: manualReminderKeyboard(remId),
        silent: false,
      });
    }
    await editOrSendResult(`<b>🔔 Reminder Posted</b>\n<i>Sent to your Reminders topic.</i>`);
    return new Response("OK");
  }

  return new Response("OK");
}
