import { CONFIRM_TTL_SECONDS, MIRROR_PAIR_TTL_SECONDS, SHORTFALL_TTL_SECONDS } from "../config/constants";
import { normalizeCategory } from "../config/categories";
import { ActionsRepo } from "../db/actions";
import { BudgetsRepo } from "../db/budgets";
import { EventsRepo } from "../db/events";
import { LedgerRepo } from "../db/ledger";
import { MirrorsRepo } from "../db/mirrors";
import { RemindersRepo } from "../db/reminders";
import { SettlementsRepo } from "../db/settlements";
import { UsersRepo } from "../db/users";
import { WorkspaceRepo } from "../db/workspace";
import { buildPersonalCsv, buildTripCsv } from "../domain/csv";
import { computeMinCashFlow } from "../domain/mincashflow";
import { displayHandle, formatINR, parseRupeesToPaise } from "../domain/money";
import { buildShareableTripReport } from "../domain/report";
import { logAuditEvent } from "../services/audit";
import { refreshPinnedDashboard } from "../services/dashboard";
import { sendToEventGroupWithRecovery } from "../services/mirror";
import { isOwner } from "../services/security";
import { TelegramClient } from "../services/telegram";
import { Env } from "../types/env";
import { EventMirrorRecord, KittyMethod, MirrorMode, Tone, WorkspaceConfig } from "../types/domain";
import { TelegramMessage } from "../types/telegram";
import {
  renderBudgetUpdatedCard,
  renderCapConfirmCard,
  renderDepositCard,
  renderHelpCard,
  renderKittySwapCard,
  renderManualReminderCard,
  renderMembersPanelCard,
  renderMirrorActiveCard,
  renderMirrorPairingCard,
  renderPeriodSummaryCard,
  renderPoolStatusCard,
  renderRetroSplitPromptCard,
  renderSettlementOverviewCard,
  renderStartCard,
  renderSwapShortfallCard,
  renderToneSettingsCard,
  renderWipeConfirmCard,
} from "../ui/cards";
import { escapeHTML, formatDisplayDate, formatYearMonthShort, istDateString, istYearMonth } from "../ui/html";
import {
  confirmKeyboard,
  depositOwnerKeyboard,
  manualReminderKeyboard,
  membersPanelKeyboard,
  mirrorActiveKeyboard,
  mirrorPairingKeyboard,
  optInRestoreKeyboard,
  periodSummaryKeyboard,
  poolStatusKeyboard,
  retroSplitKeyboard,
  settlementOverviewKeyboard,
  swapOwnerKeyboard,
  swapShortfallKeyboard,
  toneSelectorKeyboard,
  tripReportKeyboard,
} from "../ui/keyboards";
import { voiceLine } from "../ui/tones";
import { handleConfigCommand } from "./config";
import { handleEventGroupAddCommand } from "./expenses";
import { restoreEntityById } from "./callbacks/tx";

async function completeMirrorLink(params: {
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  ownerUserId: number;
  ownerLabel: string;
  eventId: number;
  eventTag: string;
  mirrorChatId: string;
  mirrorTitle: string;
  mode: MirrorMode;
  replyChatId: number | string;
  replyThreadId?: number;
}): Promise<Response> {
  const { env, tg, ctx, ws, ownerUserId, ownerLabel, eventId, eventTag, mirrorChatId, mirrorTitle, mode } = params;
  const mirrors = new MirrorsRepo(env.DB);
  const events = new EventsRepo(env.DB);

  if (ws.supergroup_id && mirrorChatId === ws.supergroup_id) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: params.replyChatId,
      message_thread_id: params.replyThreadId,
      text: `Cannot link your private workspace Supergroup as an Event Group.`,
    });
  }

  const alreadyLinked = await mirrors.getActiveByChatId(mirrorChatId);
  if (alreadyLinked && alreadyLinked.event_id !== eventId) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: params.replyChatId,
      message_thread_id: params.replyThreadId,
      text: `That group is already linked to another active event. Unlink it first.`,
    });
  }

  const linked = await mirrors.link({ eventId, mirrorChatId, mirrorTitle, mode });
  const event = await events.getById(eventId);

  ctx.waitUntil(
    (async () => {
      if (ws.supergroup_id && event) {
        await tg.sendMessage({
          chat_id: ws.supergroup_id,
          message_thread_id: event.thread_id,
          text: renderMirrorActiveCard(eventTag, linked),
          reply_markup: mirrorActiveKeyboard(eventId, linked.mode),
          silent: true,
        });
      }
      await logAuditEvent({
        env,
        tg,
        ws,
        action: "MIRROR_LINK",
        actorUserId: ownerUserId,
        actorLabel: ownerLabel,
        refType: "EVENT",
        refId: String(eventId),
        details: `linked Event Group "${mirrorTitle}" (${mirrorChatId}) to ${eventTag} [${mode}]`,
      });
    })()
  );

  const modeNote =
    mode === "COLLAB"
      ? `Collab mode active — event members can submit expenses via <code>/add 1200 dinner</code> or reply to slips with receipts (verified by the Event Manager).`
      : `Read-Only mode active — live event expenses and balances will mirror here automatically.`;

  return TelegramClient.webhookResponse("sendMessage", {
    chat_id: mirrorChatId,
    text: `<b>${escapeHTML(eventTag)}</b> · Event Group Linked\n${modeNote}`,
  });
}

export async function handleCommand(
  msg: TelegramMessage,
  env: Env,
  tg: TelegramClient,
  ctx: ExecutionContext,
  ws: WorkspaceConfig,
  activeMirror: EventMirrorRecord | null
): Promise<Response> {
  if (!msg.from || !msg.text) return new Response("OK");

  const parts = msg.text.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase().split("@")[0];
  const args = parts.slice(1);
  const threadId = msg.message_thread_id;
  const ownerActor = isOwner(env, msg.from.id);

  const users = new UsersRepo(env.DB);
  const events = new EventsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);
  const settlements = new SettlementsRepo(env.DB);
  const actions = new ActionsRepo(env.DB);
  const reminders = new RemindersRepo(env.DB);
  const mirrors = new MirrorsRepo(env.DB);
  const budgets = new BudgetsRepo(env.DB);
  const wsRepo = new WorkspaceRepo(env.DB);

  // ==========================================
  // A. Event Group Handshake (/start m_<short> OR /mirror MIR-...) — Owner Only
  // ==========================================
  if (ownerActor && (msg.chat.type === "group" || (msg.chat.type === "supergroup" && String(msg.chat.id) !== ws.supergroup_id))) {
    const firstArg = args[0] || "";
    const pairMatch =
      (cmd === "/start" && firstArg.match(/^m_([A-Z0-9]{6,12})$/i)) ||
      (cmd === "/mirror" && firstArg.match(/^MIR-([A-Z0-9]{6,12})$/i));

    if (pairMatch) {
      const token = `MIR-${pairMatch[1].toUpperCase()}`;
      const pending = await actions.consumePendingAction(token, msg.from.id);
      if (!pending || pending.action_type !== "MIRROR_PAIR") {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          text: `<i>Pairing link expired or invalid. Run /mirror inside your private #Event topic to generate a fresh link.</i>`,
        });
      }
      const payload = JSON.parse(pending.payload_json) as {
        eventId: number;
        eventTag: string;
        mode: MirrorMode;
      };
      const actor = await users.syncUser(msg.from);
      return completeMirrorLink({
        env,
        tg,
        ctx,
        ws,
        ownerUserId: actor.id,
        ownerLabel: displayHandle(actor.username, actor.first_name),
        eventId: payload.eventId,
        eventTag: payload.eventTag,
        mirrorChatId: String(msg.chat.id),
        mirrorTitle: msg.chat.title || "Event Group",
        mode: payload.mode,
        replyChatId: msg.chat.id,
      });
    }
  }

  // ==========================================
  // B. Event Group Chat Commands (Zone 2)
  // ==========================================
  if (activeMirror) {
    if (cmd === "/add") {
      const body = msg.text.replace(/^\/add(?:@\S+)?/i, "").trim();
      return handleEventGroupAddCommand({
        msg,
        body,
        env,
        tg,
        ctx,
        ws,
        mirror: activeMirror,
        isOwnerActor: ownerActor,
      });
    }

    if (cmd === "/pool" || cmd === "/status") {
      const summary = await ledger.getPoolSummary(activeMirror.event_id);
      if (!summary) return new Response("OK");
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        text: renderPoolStatusCard(summary),
        reply_markup: poolStatusKeyboard(activeMirror.event_id),
      });
    }

    if (cmd === "/settle") {
      const event = await events.getById(activeMirror.event_id);
      if (!event) return new Response("OK");
      const { members, totalSpendPaise, ledgerVersion } = await ledger.calculateEventNetBalances(event.id);
      const { transfers, parityDeltaPaise, parityAllowed } = computeMinCashFlow(members);
      const openRows = await settlements.syncOpenTransfers(event.id, event.tag, transfers, ledgerVersion);
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        text: renderSettlementOverviewCard({
          eventTag: event.tag,
          totalSpendPaise,
          memberLabels: members.map((m) => m.label),
          transfers: openRows,
          parityDeltaPaise,
          parityAllowed,
          tone: ws.tone,
        }),
        reply_markup: settlementOverviewKeyboard(event.id, openRows.length > 0, false),
      });
    }

    if (cmd === "/report") {
      const summary = await ledger.getPoolSummary(activeMirror.event_id);
      if (!summary) return new Response("OK");
      const [{ members, ledgerVersion }, categories] = await Promise.all([
        ledger.calculateEventNetBalances(activeMirror.event_id),
        ledger.getEventCategoryBreakdown(activeMirror.event_id),
      ]);
      const { transfers, parityDeltaPaise, parityAllowed } = computeMinCashFlow(members);
      const openRows = await settlements.syncOpenTransfers(activeMirror.event_id, summary.tag, transfers, ledgerVersion);
      const report = buildShareableTripReport({
        summary,
        categories,
        members,
        transfers: openRows,
        parityDeltaPaise,
        parityAllowed,
      });
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        text: `<pre>${escapeHTML(report)}</pre>`,
      });
    }

    // All other commands inside Event Group Chat are ignored silently
    return new Response("OK");
  }

  // ==========================================
  // C. Zone 1 (Owner Private Vault ONLY)
  // ==========================================
  if (!ownerActor) return new Response("OK");

  const actor = await users.syncUser(msg.from);
  const actorLabel = displayHandle(actor.username, actor.first_name);

  if (cmd === "/start") {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderStartCard(Boolean(ws.supergroup_id)),
    });
  }

  if (cmd === "/help") {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderHelpCard(),
    });
  }

  if (cmd === "/config") {
    return handleConfigCommand(msg, args, env, tg, ws);
  }

  // /pocket <amount>
  if (cmd === "/pocket") {
    const amt = args[0] ? parseRupeesToPaise(args[0]) : 0;
    if (amt <= 0) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Syntax: <code>/pocket 25000</code>`,
      });
    }
    const ym = istYearMonth();
    const updated = await budgets.setPocket(ym, amt);
    ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderBudgetUpdatedCard({
        yearMonth: ym,
        pocketPaise: updated.pocket_paise,
        spendCapPaise: updated.spend_cap_paise,
      }),
    });
  }

  // /budget: Inside #Event topic -> set/adjust event budget (/budget 20000 | /budget +5000 | /budget -2000)
  // Outside #Event topic -> personal monthly spend budget or category budget (/budget 18000 | /budget food 6000)
  if (cmd === "/budget") {
    const activeEvt = threadId ? await events.getByThreadId(threadId) : null;
    if (activeEvt) {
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
        actorTelegramId: msg.from.id,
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

    const ym = istYearMonth();
    if (args.length === 1) {
      const budgetAmt = parseRupeesToPaise(args[0]);
      if (budgetAmt <= 0) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `Syntax: <code>/budget 18000</code> or <code>/budget food 6000</code>`,
        });
      }
      const updated = await budgets.setSpendCap(ym, budgetAmt);
      ctx.waitUntil(refreshPinnedDashboard(env, tg, ws));
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderBudgetUpdatedCard({
          yearMonth: ym,
          pocketPaise: updated.pocket_paise,
          spendCapPaise: updated.spend_cap_paise,
        }),
      });
    }

    if (args.length >= 2) {
      const cat = normalizeCategory(args[0]);
      const budgetAmt = parseRupeesToPaise(args[1]);
      if (!cat || budgetAmt <= 0) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `Syntax: <code>/budget food 6000</code> (Categories: Food, Travel, Groceries, Stay, Bills, Health, Shopping, Leisure, General)`,
        });
      }
      await budgets.setCategoryCap(ym, cat, budgetAmt);
      const monthly = await budgets.getMonthlyBudget(ym);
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
      });
    }

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: `Syntax: <code>/budget 18000</code> or <code>/budget food 6000</code>`,
    });
  }

  // /today, /month, /recent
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

  // /export [YYYY-MM] (or Trip CSV if run inside #Event topic)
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
        caption: `<b>Export Ready</b> · <code>${escapeHTML(evt.tag)}</code>\n<blockquote><b>Rows:</b> <code>${rows.length}</code> expenses · <b>Total:</b> <code>${escapeHTML(formatINR(total))}</code></blockquote>`,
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
      caption: `<b>Export Ready</b> · <code>${escapeHTML(formatYearMonthShort(ym))}</code>\n<blockquote><b>Scope:</b> Personal + Event Shares\n<b>Rows:</b> <code>${rows.length}</code> transactions · <b>Total:</b> <code>${escapeHTML(formatINR(total))}</code></blockquote>`,
      silent: true,
    });
    return new Response("OK");
  }

  // /restore <ID>
  if (cmd === "/restore") {
    const refId = args[0]?.trim().toUpperCase();
    if (!refId) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Syntax: <code>/restore TX-XXXXXXXX</code> (also supports <code>DEP-</code>, <code>SWP-</code>, <code>ADJ-</code>)`,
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

  // /tone [minimal|bold|genz]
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

  // /reminders on | off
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

  // /remind [amount] [note]
  if (cmd === "/remind") {
    const body = msg.text.replace(/^\/remind(?:@\S+)?/i, "").trim();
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
        silent: false, // Sounded reminder
      });
    }
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: `Reminder posted to <b>Reminders</b>.`,
    });
  }

  // ==========================================
  // D. Event-Scoped Owner Commands (inside #Event topic)
  // ==========================================
  if (cmd === "/member" || cmd === "/members") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Use <code>/members</code> or <code>/member add Jo, Viz</code> inside an active <code>#Event</code> topic.`,
      });
    }

    const sub = (args[0] || "list").toLowerCase();
    if (sub === "add") {
      const rawList = msg.text
        .replace(/^\/members?(?:@\S+)?\s+add\s*/i, "")
        .split(/[,\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      if (rawList.length === 0) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `Syntax: <code>/member add Name1, Name2</code> (supports names, @usernames, and Telegram IDs)`,
        });
      }

      const { added, newlyActivated } = await events.addMembersSmart(evt.id, rawList, users);
      const [all, unmapped] = await Promise.all([
        events.listActiveParticipants(evt.id),
        events.listUnmappedGroupMembers(evt.id),
      ]);

      if (added.length > 0) {
        ctx.waitUntil(
          logAuditEvent({
            env,
            tg,
            ws,
            action: "MEMBER_ADD",
            actorUserId: actor.id,
            actorLabel,
            refType: "EVENT",
            refId: String(evt.id),
            details: `added ${added.map((p) => p.display_name).join(", ")} to ${evt.tag}`,
          })
        );
      }

      const panelText = renderMembersPanelCard({
        eventTag: evt.tag,
        members: all,
        eventManagerParticipantId: evt.custodian_participant_id,
        unmappedMembers: unmapped,
      });

      if (newlyActivated.length > 0) {
        const stats = await ledger.getFullGroupExpenseStats(evt.id);
        if (stats.count > 0) {
          await tg.sendMessage({
            chat_id: msg.chat.id,
            message_thread_id: threadId,
            text: panelText,
            reply_markup: membersPanelKeyboard(evt.id),
            silent: true,
          });

          const addedNames = newlyActivated.map((p) => p.display_name);
          const token = await actions.stagePendingAction({
            prefix: "ACT",
            actionType: "ADD_RETRO",
            actorTelegramId: msg.from.id,
            ttlSeconds: 300,
            payload: { eventId: evt.id, eventTag: evt.tag, addedNames },
          });

          return TelegramClient.webhookResponse("sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: threadId,
            text: renderRetroSplitPromptCard({
              eventTag: evt.tag,
              addedNames,
              expenseCount: stats.count,
              expenseTotalPaise: stats.totalPaise,
            }),
            reply_markup: retroSplitKeyboard(token),
          });
        }
      }

      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: panelText,
        reply_markup: membersPanelKeyboard(evt.id),
      });
    }

    if (sub === "remove") {
      const targetQuery = args.slice(1).join(" ").trim();
      if (!targetQuery) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `Syntax: <code>/member remove &lt;username/virtual alias&gt;</code>`,
        });
      }

      const res = await events.removeMember(evt.id, targetQuery, evt.custodian_participant_id);
      if (!res.ok) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: res.reason,
        });
      }

      const [all, unmapped] = await Promise.all([
        events.listActiveParticipants(evt.id),
        events.listUnmappedGroupMembers(evt.id),
      ]);
      ctx.waitUntil(
        logAuditEvent({
          env,
          tg,
          ws,
          action: "MEMBER_REMOVE",
          actorUserId: actor.id,
          actorLabel,
          refType: "EVENT",
          refId: String(evt.id),
          details: `deactivated ${res.member.display_name} in ${evt.tag}`,
        })
      );

      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: [
          `<i>Removed <code>${escapeHTML(res.member.display_name)}</code> from active members. Past expenses and ledger balances stay intact.</i>`,
          ``,
          renderMembersPanelCard({
            eventTag: evt.tag,
            members: all,
            eventManagerParticipantId: evt.custodian_participant_id,
            unmappedMembers: unmapped,
          }),
        ].join("\n"),
        reply_markup: membersPanelKeyboard(evt.id),
      });
    }

    if (sub === "merge") {
      if (args.length < 3) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `Syntax: <code>/member merge &lt;virtual alias&gt; &lt;@username/telegram-id&gt;</code>`,
        });
      }

      const res = await events.mergeMember(evt.id, args[1], args[2], users);
      if (!res.ok) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: res.reason,
        });
      }

      const [all, unmapped] = await Promise.all([
        events.listActiveParticipants(evt.id),
        events.listUnmappedGroupMembers(evt.id),
      ]);
      const summaryLine =
        res.mode === "MERGED"
          ? `Merged <code>${escapeHTML(res.sourceLabel)}</code> into <code>${escapeHTML(res.targetMember.display_name)}</code>.`
          : `Linked <code>${escapeHTML(res.sourceLabel)}</code> to <code>${escapeHTML(res.targetMember.display_name)}</code>.`;

      ctx.waitUntil(
        logAuditEvent({
          env,
          tg,
          ws,
          action: "MEMBER_MERGE",
          actorUserId: actor.id,
          actorLabel,
          refType: "EVENT",
          refId: String(evt.id),
          details: `${res.mode.toLowerCase()} ${res.sourceLabel} -> ${res.targetMember.display_name} in ${evt.tag}`,
        })
      );

      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: [
          `<i>${summaryLine}</i>`,
          ``,
          renderMembersPanelCard({
            eventTag: evt.tag,
            members: all,
            eventManagerParticipantId: evt.custodian_participant_id,
            unmappedMembers: unmapped,
          }),
        ].join("\n"),
        reply_markup: membersPanelKeyboard(evt.id),
      });
    }

    const [all, unmapped] = await Promise.all([
      events.listActiveParticipants(evt.id),
      events.listUnmappedGroupMembers(evt.id),
    ]);
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderMembersPanelCard({
        eventTag: evt.tag,
        members: all,
        eventManagerParticipantId: evt.custodian_participant_id,
        unmappedMembers: unmapped,
      }),
      reply_markup: membersPanelKeyboard(evt.id),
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

          // Context-aware shortfall card if source bucket dropped negative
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
      reply_markup: poolStatusKeyboard(evt.id),
    });
  }

  // /settle
  if (cmd === "/settle") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Use <code>/settle</code> inside an active <code>#Event</code> topic.`,
      });
    }
    const { members, totalSpendPaise, ledgerVersion } = await ledger.calculateEventNetBalances(evt.id);
    const { transfers, parityDeltaPaise, parityAllowed } = computeMinCashFlow(members);
    const openRows = await settlements.syncOpenTransfers(evt.id, evt.tag, transfers, ledgerVersion);

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderSettlementOverviewCard({
        eventTag: evt.tag,
        totalSpendPaise,
        memberLabels: members.map((m) => m.label),
        transfers: openRows,
        parityDeltaPaise,
        parityAllowed,
        tone: ws.tone,
      }),
      reply_markup: settlementOverviewKeyboard(evt.id, openRows.length > 0, true),
    });
  }

  // /report -> Copy-paste WhatsApp-ready <pre> block
  if (cmd === "/report") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Use <code>/report</code> inside an active <code>#Event</code> topic.`,
      });
    }
    const summary = await ledger.getPoolSummary(evt.id);
    if (!summary) return new Response("OK");
    const [{ members, ledgerVersion }, categories] = await Promise.all([
      ledger.calculateEventNetBalances(evt.id),
      ledger.getEventCategoryBreakdown(evt.id),
    ]);
    const { transfers, parityDeltaPaise, parityAllowed } = computeMinCashFlow(members);
    const openRows = await settlements.syncOpenTransfers(evt.id, evt.tag, transfers, ledgerVersion);
    const report = buildShareableTripReport({
      summary,
      categories,
      members,
      transfers: openRows,
      parityDeltaPaise,
      parityAllowed,
    });
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: `<pre>${escapeHTML(report)}</pre>`,
      reply_markup: tripReportKeyboard(evt.id, true),
    });
  }

  // /mirror (Pre-link M37, Fallback /mirror <group_id> [collab], or Active M37B)
  if (cmd === "/mirror") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Use <code>/mirror</code> inside an active <code>#Event</code> topic.`,
      });
    }

    const existing = await mirrors.getByEventId(evt.id);
    if (existing) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderMirrorActiveCard(evt.tag, existing),
        reply_markup: mirrorActiveKeyboard(evt.id, existing.mode),
      });
    }

    // Fallback: /mirror -419283746 [collab]
    if (args[0] && /^-\d+$/.test(args[0])) {
      const targetGroupId = args[0];
      const [chatRes, ownerMemberRes] = await Promise.all([
        tg.getChat(targetGroupId),
        tg.getChatMember(targetGroupId, msg.from.id),
      ]);
      if (!chatRes.ok || !chatRes.result) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `Could not reach group <code>${escapeHTML(targetGroupId)}</code>. Make sure Wayfare is added to that group first.`,
        });
      }
      const ownerStatus = ownerMemberRes.result?.status;
      if (!ownerMemberRes.ok || (ownerStatus !== "creator" && ownerStatus !== "administrator")) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `You must be an admin or creator of <code>${escapeHTML(chatRes.result.title || targetGroupId)}</code> to link it.`,
        });
      }

      // Inherit toggled mode from any active M37 pairing token, or explicit arg
      let mode: MirrorMode = args[1]?.toLowerCase() === "collab" ? "COLLAB" : "READ_ONLY";
      const pendingPair = await actions.findLatestPendingMirrorPairForEvent(evt.id, msg.from.id);
      if (pendingPair) {
        try {
          const p = JSON.parse(pendingPair.payload_json) as { mode?: MirrorMode };
          if (!args[1] && p.mode) mode = p.mode;
        } catch {
          // ignore
        }
        await actions.deletePendingAction(pendingPair.token);
      }

      return completeMirrorLink({
        env,
        tg,
        ctx,
        ws,
        ownerUserId: actor.id,
        ownerLabel: actorLabel,
        eventId: evt.id,
        eventTag: evt.tag,
        mirrorChatId: targetGroupId,
        mirrorTitle: chatRes.result.title || "Event Group",
        mode,
        replyChatId: msg.chat.id,
        replyThreadId: threadId,
      });
    }

    // Cache bot username on demand so [ Select Group ] deep link always works
    let botUsername = ws.bot_username;
    if (!botUsername) {
      const me = await tg.getMe();
      if (me.ok && me.result?.username) {
        botUsername = me.result.username;
        await wsRepo.setBotUsername(botUsername);
      }
    }

    const initialMode: MirrorMode = args[0]?.toLowerCase() === "collab" ? "COLLAB" : "READ_ONLY";
    const token = await actions.stagePendingAction({
      prefix: "MIR",
      actionType: "MIRROR_PAIR",
      actorTelegramId: msg.from.id,
      ttlSeconds: MIRROR_PAIR_TTL_SECONDS,
      payload: { eventId: evt.id, eventTag: evt.tag, mode: initialMode },
    });

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderMirrorPairingCard({ eventTag: evt.tag, token, mode: initialMode }),
      reply_markup: mirrorPairingKeyboard({ token, mode: initialMode, botUsername }),
    });
  }

  // /wipe & /hardwipe #Tag
  if (cmd === "/wipe") {
    const evt = threadId ? await events.getByThreadId(threadId) : null;
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Use <code>/wipe</code> inside an active <code>#Event</code> topic.`,
      });
    }
    const stats = await events.getEventStats(evt.id);
    const token = await actions.stagePendingAction({
      prefix: "ACT",
      actionType: "WIPE",
      actorTelegramId: msg.from.id,
      ttlSeconds: CONFIRM_TTL_SECONDS,
      payload: { eventId: evt.id, eventTag: evt.tag },
    });
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderWipeConfirmCard(evt.tag, stats, false),
      reply_markup: confirmKeyboard(token, "Confirm Archive"),
    });
  }

  if (cmd === "/hardwipe") {
    const tag = args[0];
    if (!tag) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Syntax: <code>/hardwipe #EventTag</code>`,
      });
    }
    const evt = await events.getByTag(tag, true);
    if (!evt) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Event <code>${escapeHTML(tag)}</code> not found.`,
      });
    }
    const stats = await events.getEventStats(evt.id);
    const token = await actions.stagePendingAction({
      prefix: "ACT",
      actionType: "HARDWIPE",
      actorTelegramId: msg.from.id,
      ttlSeconds: CONFIRM_TTL_SECONDS,
      payload: { eventId: evt.id, eventTag: evt.tag },
    });
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderWipeConfirmCard(evt.tag, stats, true),
      reply_markup: confirmKeyboard(token, "Permanently Purge"),
    });
  }

  return new Response("OK");
}
