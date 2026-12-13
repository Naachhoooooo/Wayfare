import { normalizeCategory } from "../../config/categories";
import { UNDO_TTL_SECONDS } from "../../config/constants";
import { buildPersonalCsv, buildTripCsv } from "../../domain/csv";
import { parseRupeesToPaise } from "../../domain/money";
import { refreshPinnedDashboard } from "../../services/dashboard";
import { TelegramClient } from "../../services/telegram";
import { Tone } from "../../types/domain";
import {
  renderActiveEventsCard,
  renderBudgetUpdatedCard,
  renderCommandSyntaxCard,
  renderCsvExportCaption,
  renderHelpCard,
  renderHelpQuickCard,
  renderManualReminderCard,
  renderPeriodSummaryCard,
  renderStartCard,
  renderToneSettingsCard,
} from "../../ui/cards";
import { escapeHTML, formatDisplayDate, formatYearMonthShort, istDateString, istYearMonth } from "../../ui/html";
import {
  activeEventsKeyboard,
  budgetUndoKeyboard,
  helpFullKeyboard,
  helpQuickKeyboard,
  manualReminderKeyboard,
  optInRestoreKeyboard,
  periodSummaryKeyboard,
  startActiveKeyboard,
  toneSelectorKeyboard,
} from "../../ui/keyboards";
import { voiceLine } from "../../ui/tones";
import { restoreEntityById } from "../callbacks/tx";
import { handleConfigCommand } from "../config";
import { OwnerCommandContext } from "./context";

export async function handlePersonalAndWorkspaceCommands(c: OwnerCommandContext): Promise<Response | null> {
  const { msg, cmd, args, threadId, env, tg, ctx, ws, actor, actorLabel, repos } = c;
  const { actions, budgets, events, ledger, reminders, users, wsRepo } = repos;

  if (cmd === "/start") {
    const configured = Boolean(ws.supergroup_id);
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderStartCard(configured),
      reply_markup: configured ? startActiveKeyboard() : helpQuickKeyboard(),
    });
  }

  if (cmd === "/events") {
    const active = await events.listActive();
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderActiveEventsCard(active),
      ...(active.length > 0 ? { reply_markup: activeEventsKeyboard(active) } : {}),
    });
  }

  if (cmd === "/help") {
    const mode = (args[0] || "").toLowerCase();
    const showFull = mode === "full" || mode === "all";
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: showFull ? renderHelpCard() : renderHelpQuickCard(),
      reply_markup: showFull ? helpFullKeyboard() : helpQuickKeyboard(),
    });
  }

  if (cmd === "/config") {
    return handleConfigCommand(msg, args, env, tg, ws);
  }

  if (cmd === "/pocket") {
    const amt = args[0] ? parseRupeesToPaise(args[0]) : 0;
    if (amt <= 0) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/pocket",
          title: "Set Monthly Pocket / Income",
          syntax: "/pocket <amount>",
          examples: ["/pocket 25000", "/pocket 40k"],
          note: "Updates your current month's pocket on the pinned Dashboard (with 1-tap Undo).",
        }),
      });
    }
    const ym = istYearMonth();
    const prev = await budgets.getMonthlyBudget(ym);
    const updated = await budgets.setPocket(ym, amt);
    const undoToken = await actions.stagePendingAction({
      actionType: "UNDO_BUDGET",
      actorTelegramId: actor.telegram_id,
      payload: {
        kind: "MONTHLY",
        yearMonth: ym,
        prevPocketPaise: prev.pocket_paise,
        prevSpendCapPaise: prev.spend_cap_paise,
        label: "Monthly Pocket",
      },
      ttlSeconds: UNDO_TTL_SECONDS,
    });
    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderBudgetUpdatedCard({
        yearMonth: ym,
        pocketPaise: updated.pocket_paise,
        spendCapPaise: updated.spend_cap_paise,
      }),
      reply_markup: budgetUndoKeyboard(undoToken),
    });
  }

  // Personal monthly / category /budget (event-scoped /budget is handled in pool.ts)
  if (cmd === "/budget") {
    const activeEvt = threadId ? await events.getByThreadId(threadId) : null;
    if (activeEvt) return null;

    const budgetSyntaxCard = () =>
      renderCommandSyntaxCard({
        command: "/budget",
        title: "Set Monthly or Category Budget",
        syntax: "/budget <amount>  |  /budget <category> <amount>",
        examples: ["/budget 18000", "/budget food 6000", "/budget travel 4000"],
        note: "Categories: Food, Travel, Groceries, Stay, Bills, Health, Shopping, Leisure, General.",
      });

    const ym = istYearMonth();
    if (args.length === 1) {
      const budgetAmt = parseRupeesToPaise(args[0]);
      if (budgetAmt <= 0) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: budgetSyntaxCard(),
        });
      }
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
      ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderBudgetUpdatedCard({
          yearMonth: ym,
          pocketPaise: updated.pocket_paise,
          spendCapPaise: updated.spend_cap_paise,
        }),
        reply_markup: budgetUndoKeyboard(undoToken),
      });
    }

    if (args.length >= 2) {
      const cat = normalizeCategory(args[0]);
      const budgetAmt = parseRupeesToPaise(args[1]);
      if (!cat || budgetAmt <= 0) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: budgetSyntaxCard(),
        });
      }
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
      ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderBudgetUpdatedCard({
          yearMonth: ym,
          pocketPaise: monthly.pocket_paise,
          spendCapPaise: monthly.spend_cap_paise,
          categoryUpdate: { category: cat, capPaise: budgetAmt },
        }),
        reply_markup: budgetUndoKeyboard(undoToken),
      });
    }

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: budgetSyntaxCard(),
    });
  }

  if (cmd === "/today") {
    const today = istDateString(0);
    const { totalPaise, entries } = await ledger.getPersonalPeriodEntries(today, today);
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderPeriodSummaryCard({
        title: "Today's Spend",
        subtitle: formatDisplayDate(today),
        totalPaise,
        entries,
      }),
      reply_markup: periodSummaryKeyboard(),
    });
  }

  if (cmd === "/month" || cmd === "/recent") {
    const ym = istYearMonth();
    const { totalPaise, entries } = await ledger.getPersonalPeriodEntries(`${ym}-01`, `${ym}-31`);
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderPeriodSummaryCard({
        title: cmd === "/recent" ? "Recent Personal Spends" : "Monthly Personal Spend",
        subtitle: formatYearMonthShort(ym),
        totalPaise,
        entries,
      }),
      reply_markup: periodSummaryKeyboard(),
    });
  }

  if (cmd === "/export") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (evt) {
      const rows = await ledger.exportTripRows(evt.id);
      const csv = buildTripCsv(rows);
      const total = rows.reduce((a, r) => a + r.amount_paise, 0);
      await tg.sendTextFile({
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        filename: `wayfare-${evt.tag.replace(/^#/, "").toLowerCase()}.csv`,
        content: csv,
        caption: renderCsvExportCaption({
          label: evt.tag,
          rowCount: rows.length,
          rowUnit: "expenses",
          totalPaise: total,
        }),
        silent: true,
      });
      return new Response("OK");
    }

    const ym = args[0] && /^\d{4}-\d{2}$/.test(args[0]) ? args[0] : istYearMonth();
    const rows = await ledger.exportPersonalMonthRows(actor.id, ym);
    const csv = buildPersonalCsv(rows);
    const total = rows.reduce((a, r) => a + (r.owner_share_paise ?? r.amount_paise), 0);
    await tg.sendTextFile({
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      filename: `wayfare-personal-${ym}.csv`,
      content: csv,
      caption: renderCsvExportCaption({
        label: formatYearMonthShort(ym),
        scope: "Personal + Events",
        rowCount: rows.length,
        rowUnit: "tx",
        totalPaise: total,
      }),
      silent: true,
    });
    return new Response("OK");
  }

  if (cmd === "/restore") {
    const refId = args[0]?.trim().toUpperCase();
    if (!refId) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/restore",
          title: "Restore an Undone Record",
          syntax: "/restore <Record-ID>",
          examples: ["/restore TX-AB12CD34", "/restore IOU-AB12CD34", "/restore DEP-AB12CD34"],
          note: "Supports TX-, DEP-, SWP-, ADJ-, and IOU- IDs from your Audit Log.",
        }),
      });
    }
    const ok = await restoreEntityById({ env, tg, ws, actor, actorLabel, refId });
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: ok
        ? `Restored <code>${escapeHTML(refId)}</code> and reposted its card.`
        : `Record <code>${escapeHTML(refId)}</code> not found or already active.`,
    });
  }

  if (cmd === "/tone") {
    const arg = args[0]?.toUpperCase();
    if (arg === "MINIMAL" || arg === "BOLD" || arg === "GENZ") {
      await wsRepo.setTone(arg as Tone);
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderToneSettingsCard(arg as Tone, voiceLine(arg as Tone, "tone_switched")),
        reply_markup: toneSelectorKeyboard(arg as Tone),
      });
    }
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderToneSettingsCard(ws.tone),
      reply_markup: toneSelectorKeyboard(ws.tone),
    });
  }

  if (cmd === "/reminders") {
    const mode = (args[0] || "").toLowerCase();
    if (mode === "off") {
      await users.setGlobalReminderOptIn(actor.id, false);
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `<b>Reminder Preferences</b>\nAutomated split nudges are now <b>OFF</b>.`,
        reply_markup: optInRestoreKeyboard(),
      });
    }
    if (mode === "on") {
      await users.setGlobalReminderOptIn(actor.id, true);
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `<b>Reminder Preferences</b>\nAutomated split nudges are now <b>ON</b>.`,
      });
    }
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: `<b>Reminder Preferences</b>\nGlobal split nudges: <b>${actor.reminder_opt_in === 1 ? "ON" : "OFF"}</b>\nUse <code>/reminders on</code> or <code>/reminders off</code>. To mute an individual transfer, tap <b>Mute</b> on its settlement card.`,
    });
  }

  if (cmd === "/remind") {
    const body = (msg.text || "").replace(/^\/remind(?:@\S+)?/i, "").trim();
    if (!body) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/remind",
          title: "Post a Manual Reminder",
          syntax: "/remind [amount] <note>",
          examples: ["/remind 1200 electricity bill", "/remind collect 500 from Jo", "/remind renew metro pass"],
          note: "Posts a sounded reminder card with Mark Resolved to your Reminders topic.",
        }),
      });
    }
    const amtMatch = body.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?k?)/i);
    const amountPaise = amtMatch ? parseRupeesToPaise(amtMatch[1]) : 0;
    const title = body.replace(amtMatch ? amtMatch[0] : "", "").replace(/\s+/g, " ").trim() || "Pending Action";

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
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: `Reminder posted to <b>Reminders</b>.`,
    });
  }

  return null;
}
