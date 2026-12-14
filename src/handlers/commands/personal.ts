import { normalizeCategory } from "../../config/categories";
import { UNDO_TTL_SECONDS } from "../../config/constants";
import { WorkspaceRepo } from "../../db/workspace";
import { parseAddBalanceCommand, parsePocketArg } from "../../domain/balance-parser";
import { buildPersonalCsv, buildTrackerCsv, buildTripCsv } from "../../domain/csv";
import { formatINR, parseManualReminderText, parseRupeesToPaise } from "../../domain/money";
import { parseBareAmountOnly } from "../../domain/parser";
import { logAuditEvent } from "../../services/audit";
import {
  buildStartHomeSnapshot,
  refreshEventPinnedDashboards,
  refreshPinnedDashboard,
  refreshTrackerPinnedDashboard,
} from "../../services/dashboard";
import { syncPinnedRemindersSettingsCard } from "../../services/reminders";
import { TelegramClient } from "../../services/telegram";
import { ReminderCadenceHours } from "../../types/domain";
import {
  renderActiveEventsCard,
  renderBalanceAddedCard,
  renderBudgetUpdatedCard,
  renderCommandSyntaxCard,
  renderCsvExportCaption,
  renderHelpCard,
  renderHelpQuickCard,
  renderManualReminderCard,
  renderPeriodSummaryCard,
  renderRemindersSettingsCard,
  renderStartCard,
  renderTrackerDashboardCard,
} from "../../ui/cards";
import {
  escapeHTML,
  formatCadenceLabel,
  formatDisplayDate,
  formatYearMonthShort,
  istDateString,
  istYearMonth,
} from "../../ui/html";
import {
  activeEventsKeyboard,
  balanceAddedKeyboard,
  balancesHubKeyboard,
  budgetUndoKeyboard,
  helpFullKeyboard,
  helpQuickKeyboard,
  manualReminderKeyboard,
  periodSummaryKeyboard,
  remindersSettingsKeyboard,
  startActiveKeyboard,
  trackerDashboardKeyboard,
} from "../../ui/keyboards";
import { buildBalancesHubCardText } from "../callbacks/hub";
import { restoreEntityById } from "../callbacks/tx";
import { handleConfigCommand } from "../config";
import { startTransactionDraft } from "../drafts";
import { handleExpenseMessage } from "../expenses";
import { OwnerCommandContext } from "./context";

export async function handlePersonalAndWorkspaceCommands(c: OwnerCommandContext): Promise<Response | null> {
  const { msg, cmd, args, threadId, env, tg, ctx, ws, actor, actorLabel, repos } = c;
  const { actions, balance, budgets, events, ledger, reminders, trackers, users } = repos;

  if (cmd === "/start") {
    const configured = Boolean(ws.supergroup_id);
    if (msg.chat.type === "private") {
      ctx.waitUntil(
        refreshPinnedDashboard(env, tg, ws, {
          targetSurface: "DM",
          dmChatId: String(msg.chat.id),
          forceRepin: !ws.dm_dashboard_message_id,
        }).catch((e) => console.warn("DM pinned dashboard sync failed:", e))
      );
    }
    const snapshot = configured
      ? await buildStartHomeSnapshot(env, actor.id).catch(() => undefined)
      : undefined;
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderStartCard(configured, snapshot),
      reply_markup: configured
        ? startActiveKeyboard(
            snapshot
              ? {
                  activeEventsCount: snapshot.activeEventsCount,
                  ledgersCount: snapshot.activeLedgersCount,
                  owedOpenCount: snapshot.owedOpenCount,
                }
              : undefined
          )
        : helpQuickKeyboard(),
    });
  }

  if (cmd === "/add") {
    const body = (msg.text || "").replace(/^\/add(?:@\S+)?/i, "").trim();
    const activeEvt = threadId ? await events.getByThreadId(threadId) : null;
    const activeTracker = !activeEvt && threadId ? await trackers.getByThreadId(threadId) : null;
    const bareAmountPaise = body ? parseBareAmountOnly(body) : null;

    if (!body || bareAmountPaise !== null) {
      const scope = activeEvt ? "EVENT" : "PERSONAL";
      const scopeLabel = activeEvt ? activeEvt.tag : activeTracker ? activeTracker.tag : "Personal";
      const targetThreadId =
        msg.chat.type === "private"
          ? undefined
          : activeEvt
            ? activeEvt.thread_id
            : activeTracker
              ? activeTracker.thread_id ?? threadId
              : threadId === ws.topic_dashboard && ws.topic_personal
                ? ws.topic_personal
                : threadId;

      await startTransactionDraft({
        env,
        tg,
        chatId: msg.chat.id,
        threadId: targetThreadId,
        actorTelegramId: msg.from!.id,
        scope,
        eventId: activeEvt?.id ?? null,
        trackerId: activeTracker?.id ?? null,
        scopeLabel,
        initialAmountPaise: bareAmountPaise,
        isEventGroup: false,
      });
      return new Response("OK");
    }

    // One-line "/add 450 petrol" delegates to the natural expense pipeline
    return handleExpenseMessage({ ...msg, text: body }, env, tg, ctx, ws);
  }

  if (cmd === "/dashboard") {
    const activeEvt = threadId ? await events.getByThreadId(threadId) : null;
    if (activeEvt) {
      await refreshEventPinnedDashboards(env, tg, ws, activeEvt.id, {
        targetSurface: "TOPIC",
        repostFresh: true,
        forceRepin: true,
      });
      return new Response("OK");
    }
    const activeTracker = threadId ? await trackers.getByThreadId(threadId) : null;
    if (activeTracker) {
      await refreshTrackerPinnedDashboard(env, tg, ws, activeTracker.id, {
        repostFresh: true,
        forceRepin: true,
      });
      return new Response("OK");
    }
    if (msg.chat.type === "private") {
      await refreshPinnedDashboard(env, tg, ws, {
        targetSurface: "DM",
        dmChatId: String(msg.chat.id),
        repostFresh: true,
        forceRepin: true,
      });
      return new Response("OK");
    }
    await refreshPinnedDashboard(env, tg, ws, {
      targetSurface: "SUPERGROUP",
      repostFresh: true,
      forceRepin: true,
    });
    return new Response("OK");
  }

  if (cmd === "/balances" || cmd === "/balance") {
    const text = await buildBalancesHubCardText(env, actor.id);
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text,
      reply_markup: balancesHubKeyboard(),
    });
  }

  if (cmd === "/events") {
    const active = await events.listActive();
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderActiveEventsCard(active),
      reply_markup: activeEventsKeyboard(active),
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
    return handleConfigCommand(msg, args, env, tg, ws, actor);
  }

  if (cmd === "/addbal") {
    const body = (msg.text || "").replace(/^\/addbal(?:@\S+)?/i, "").trim();
    const parsed = parseAddBalanceCommand(body, "Pocket Money");
    if (!parsed) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/addbal",
          title: "Add Pocket Money / Balance Top-up",
          syntax: "/addbal <amount> [note] [upi|cash|card]",
          examples: [
            "/addbal 2000 pocket money cash",
            "/addbal 5000 allowance upi",
            "/addbal 1500",
          ],
          note: "Logs a pocket money top-up (with Method & Undo) and adds it directly to your Monthly Balance.",
        }),
      });
    }

    const ym = istYearMonth();
    const today = istDateString(0);
    const { credit, monthly } = await balance.create({
      yearMonth: ym,
      amountPaise: parsed.amountPaise,
      paymentMethod: parsed.paymentMethod,
      note: parsed.note,
      creditDate: today,
    });

    const overview = await ledger.getOwnerMonthOverview(actor.id, ym);
    const totalSpent = overview.personalPaise + overview.tripSharePaise;
    const deductedSpent = Math.max(0, totalSpent - overview.alreadyPaidPaise);
    const remainingPaise = monthly.pocket_paise - deductedSpent;

    const sent = await tg.sendMessage({
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderBalanceAddedCard({
        credit,
        pocketPaise: monthly.pocket_paise,
        remainingPaise,
      }),
      reply_markup: balanceAddedKeyboard(credit.id, credit.payment_method),
      silent: true,
    });

    ctx.waitUntil(
      Promise.all([
        sent.ok && sent.result?.message_id
          ? balance.setMessages(credit.id, String(msg.chat.id), sent.result.message_id)
          : Promise.resolve(),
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

  if (cmd === "/pocket") {
    const parsed = args[0] ? parsePocketArg(args[0]) : null;
    if (!parsed) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/pocket",
          title: "Set or Adjust Monthly Balance",
          syntax: "/pocket <amount|+amount|-amount>",
          examples: ["/pocket 25000", "/pocket +5000", "/pocket -2000"],
          note: "Set your monthly balance total, or use + / - to add or subtract from it (with 1-tap Undo).",
        }),
      });
    }
    const ym = istYearMonth();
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
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderBudgetUpdatedCard({
        yearMonth: ym,
        pocketPaise: updated.pocket_paise,
        spendCapPaise: updated.spend_cap_paise,
        deltaNote,
      }),
      reply_markup: budgetUndoKeyboard(undoToken),
    });
  }

  // Personal monthly / category / tracker /budget (event-scoped /budget is handled in pool.ts)
  if (cmd === "/budget") {
    const activeEvt = threadId ? await events.getByThreadId(threadId) : null;
    if (activeEvt) return null;

    // Inside a Solo Personal Tracker topic -> set or clear lifetime tracker budget
    const activeTracker = threadId ? await trackers.getByThreadId(threadId) : null;
    if (activeTracker) {
      const amtRaw = args[0]?.trim();
      if (!amtRaw) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: renderCommandSyntaxCard({
            command: "/budget",
            title: `Set ${activeTracker.tag} Lifetime Budget`,
            syntax: "/budget <amount|0>",
            examples: ["/budget 25000", "/budget 0"],
            note: "Set a cumulative budget bar for this tracker, or 0 to track uncapped.",
          }),
        });
      }
      const budgetPaise = amtRaw === "0" ? 0 : parseRupeesToPaise(amtRaw);
      if (amtRaw !== "0" && budgetPaise <= 0) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `Invalid budget amount <code>${escapeHTML(amtRaw)}</code>. Use a number like <code>25000</code> or <code>0</code> to clear.`,
        });
      }
      const prevBudgetPaise = activeTracker.target_budget_paise;
      await trackers.setBudget(activeTracker.id, budgetPaise);
      const summary = await trackers.getSummary(activeTracker.id, istYearMonth());
      const undoToken = await actions.stagePendingAction({
        actionType: "AUDIT_UNDO",
        actorTelegramId: actor.telegram_id,
        payload: {
          kind: "TRACKER_BUDGET",
          trackerId: activeTracker.id,
          prevBudgetPaise,
        },
        ttlSeconds: UNDO_TTL_SECONDS,
      });
      ctx.waitUntil(
        Promise.all([
          refreshTrackerPinnedDashboard(env, tg, ws, activeTracker.id),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "TRACKER_BUDGET",
            actorUserId: actor.id,
            actorLabel,
            refType: "TRACKER",
            refId: String(activeTracker.id),
            details: `updated ${activeTracker.tag} budget to ${budgetPaise > 0 ? formatINR(budgetPaise) : "uncapped"}`,
            undoAction: { code: "ACT", ref: undoToken },
          }),
        ])
      );
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: summary
          ? renderTrackerDashboardCard(summary)
          : `Updated budget for <code>${escapeHTML(activeTracker.tag)}</code>.`,
        ...(summary ? { reply_markup: trackerDashboardKeyboard(summary.tracker, false) } : {}),
      });
    }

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
        title: "🌞 Today's Expense",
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
        title: cmd === "/recent" ? "📅 Recent Expenses" : "📅 Month Overview",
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

    const activeTracker = threadId ? await trackers.getByThreadId(threadId) : null;
    if (activeTracker) {
      const rows = await trackers.exportRows(activeTracker.id);
      const csv = buildTrackerCsv(activeTracker.tag, rows);
      const total = rows.reduce((a, r) => a + r.amount_paise, 0);
      await tg.sendTextFile({
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        filename: `wayfare-ledger-${activeTracker.tag.replace(/^#+/, "").toLowerCase()}.csv`,
        content: csv,
        caption: renderCsvExportCaption({
          label: activeTracker.tag,
          scope: "Long-Term Ledger",
          rowCount: rows.length,
          rowUnit: rows.length === 1 ? "entry" : "entries",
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
          examples: [
            "/restore TX-AB12CD34",
            "/restore BAL-AB12CD34",
            "/restore IOU-AB12CD34",
            "/restore DEP-AB12CD34",
          ],
          note: "Supports TX-, BAL-, DEP-, SWP-, ADJ-, and IOU- IDs from your Audit Log.",
        }),
      });
    }
    const ok = await restoreEntityById({ env, tg, ws, actor, actorLabel, refId });
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: ok
        ? `<b>♻️ Restored</b> · <code>${escapeHTML(refId)}</code>\n<i>Record is active again and its card has been reposted.</i>`
        : `Record <code>${escapeHTML(refId)}</code> not found or already active.`,
    });
  }

  if (cmd === "/reminders") {
    const mode = (args[0] || "").toLowerCase();
    const wsRepo = new WorkspaceRepo(env.DB);
    let currentWs = ws;
    let currentActor = actor;
    let notice: string | undefined;

    if (mode === "off") {
      await wsRepo.setReminderCadence(0);
      currentWs = { ...ws, reminder_cadence_hours: 0 };
      notice = "Periodic reminders paused (Off).";
    } else if (mode === "on") {
      const nextCadence: ReminderCadenceHours = ws.reminder_cadence_hours > 0 ? ws.reminder_cadence_hours : 72;
      await Promise.all([
        wsRepo.setReminderCadence(nextCadence),
        users.setGlobalReminderOptIn(actor.id, true),
        wsRepo.setIouRemindersEnabled(true),
      ]);
      currentWs = { ...ws, reminder_cadence_hours: nextCadence, iou_reminders_enabled: 1 };
      currentActor = { ...actor, reminder_opt_in: 1 };
      notice = `Periodic reminders enabled (${formatCadenceLabel(nextCadence)}).`;
    } else if (mode === "daily" || mode === "1d" || mode === "24h") {
      await wsRepo.setReminderCadence(24);
      currentWs = { ...ws, reminder_cadence_hours: 24 };
      notice = "Periodic cadence set to Daily.";
    } else if (mode === "3d" || mode === "3days" || mode === "72h") {
      await wsRepo.setReminderCadence(72);
      currentWs = { ...ws, reminder_cadence_hours: 72 };
      notice = "Periodic cadence set to Every 3 Days.";
    } else if (mode === "weekly" || mode === "7d" || mode === "168h") {
      await wsRepo.setReminderCadence(168);
      currentWs = { ...ws, reminder_cadence_hours: 168 };
      notice = "Periodic cadence set to Weekly.";
    }

    if (notice && currentWs.reminders_settings_message_id) {
      ctx.waitUntil(
        syncPinnedRemindersSettingsCard({ env, tg, ws: currentWs, actor: currentActor }).catch(() => undefined)
      );
    }

    const isInRemindersTopic =
      Boolean(currentWs.topic_reminders) && threadId === currentWs.topic_reminders;

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderRemindersSettingsCard({
        cadenceHours: currentWs.reminder_cadence_hours,
        splitNudgesOn: currentActor.reminder_opt_in === 1,
        iouRemindersOn: currentWs.iou_reminders_enabled === 1,
        isPinnedInTopic: Boolean(currentWs.reminders_settings_message_id),
        notice,
      }),
      reply_markup: remindersSettingsKeyboard({
        cadenceHours: currentWs.reminder_cadence_hours,
        splitNudgesOn: currentActor.reminder_opt_in === 1,
        iouRemindersOn: currentWs.iou_reminders_enabled === 1,
        includeBackToConfig: !isInRemindersTopic && Boolean(currentWs.supergroup_id),
      }),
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
    const { title, amountPaise } = parseManualReminderText(body);

    const remId = await reminders.createReminder({ kind: "MANUAL", title, amountPaise });
    if (ws.supergroup_id && ws.topic_reminders) {
      await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: ws.topic_reminders,
        text: renderManualReminderCard({ title, amountPaise }),
        reply_markup: manualReminderKeyboard(remId),
        silent: false,
      });
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Reminder posted to <b>Reminders</b>.`,
      });
    }
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderManualReminderCard({ title, amountPaise }),
      reply_markup: manualReminderKeyboard(remId),
    });
  }

  return null;
}
