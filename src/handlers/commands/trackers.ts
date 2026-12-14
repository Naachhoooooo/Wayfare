// Long-Term Ledgers Command Handler (/ledger)
// Supports standalone folders (DM/Personal) AND auto-provisioned solo Supergroup topics.

import { TOPIC_COLORS, UNDO_TTL_SECONDS } from "../../config/constants";
import { normalizeTrackerTag } from "../../db/trackers";
import { formatINR, parseRupeesToPaise } from "../../domain/money";
import { parseBareAmountOnly, parseExpenseString } from "../../domain/parser";
import { logAuditEvent } from "../../services/audit";
import {
  checkAndAlertCategoryBudget,
  refreshPinnedDashboard,
  refreshTrackerPinnedDashboard,
} from "../../services/dashboard";
import { syncPersonalTxTopicMirror } from "../../services/ledger-routing";
import { TelegramClient } from "../../services/telegram";
import {
  renderCommandSyntaxCard,
  renderPersonalExpenseSlip,
  renderTrackerCreatedCard,
  renderTrackerDashboardCard,
  renderTrackersOverviewCard,
} from "../../ui/cards";
import { escapeHTML, istYearMonth } from "../../ui/html";
import {
  personalSlipKeyboard,
  trackerDashboardKeyboard,
  trackersOverviewKeyboard,
} from "../../ui/keyboards";
import { startTransactionDraft } from "../drafts";
import { OwnerCommandContext } from "./context";

export async function handleTrackerCommands(c: OwnerCommandContext): Promise<Response | null> {
  const { msg, cmd, args, threadId, env, tg, ctx, ws, actor, actorLabel, repos } = c;
  if (cmd !== "/ledger") return null;

  const { actions, trackers, ledger } = repos;

  // 1. /ledger (no args) -> Overview of all active Long-Term Ledgers
  if (args.length === 0) {
    const [list, archivedCount] = await Promise.all([
      trackers.listActive(),
      trackers.countArchived(),
    ]);
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderTrackersOverviewCard(list, archivedCount),
      reply_markup: trackersOverviewKeyboard(list, archivedCount),
    });
  }

  const sub = args[0].toLowerCase();

  // 2. /ledger new <name> [budget]
  if (sub === "new" || sub === "create" || sub === "add") {
    const rest = args.slice(1);
    if (rest.length === 0) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/ledger new",
          title: "Create a Long-Term Ledger",
          syntax: "/ledger new <name> [lifetime_budget]",
          examples: [
            "/ledger new Doctor",
            "/ledger new Advocate 50000",
            "/ledger new HomeRenovation 200000",
          ],
          note: "Creates a lifetime personal ledger (and a solo #Topic in your Supergroup if linked).",
        }),
      });
    }

    let budgetPaise = 0;
    let nameParts = rest;
    if (rest.length >= 2) {
      const maybeBudget = parseRupeesToPaise(rest[rest.length - 1]);
      if (maybeBudget > 0) {
        budgetPaise = maybeBudget;
        nameParts = rest.slice(0, -1);
      }
    }

    const rawName = nameParts.join(" ").trim();
    const { tag } = normalizeTrackerTag(rawName);
    const existing = await trackers.getByTag(tag);

    let soloThreadId: number | null = existing?.thread_id ?? null;
    if (!soloThreadId && ws.supergroup_id) {
      const topicRes = await tg
        .createForumTopic(ws.supergroup_id, tag, TOPIC_COLORS.GREEN)
        .catch(() => null);
      if (topicRes?.ok && topicRes.result?.message_thread_id) {
        soloThreadId = topicRes.result.message_thread_id;
      }
    }

    const created = await trackers.create({
      name: rawName,
      tag,
      threadId: soloThreadId,
      targetBudgetPaise: budgetPaise,
    });

    ctx.waitUntil(
      Promise.all([
        soloThreadId
          ? refreshTrackerPinnedDashboard(env, tg, ws, created.id, { forceRepin: true })
          : Promise.resolve(),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TRACKER_CREATE",
          actorUserId: actor.id,
          actorLabel,
          refType: "TRACKER",
          refId: String(created.id),
          details: `created long-term ledger ${created.tag}${budgetPaise > 0 ? ` (budget ${formatINR(budgetPaise)})` : ""}`,
        }),
      ])
    );

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderTrackerCreatedCard({
        tracker: created,
        hasSoloTopic: Boolean(created.thread_id),
      }),
      reply_markup: trackerDashboardKeyboard(created, true),
    });
  }

  // 3. /ledger budget <name> <amount|0>
  if (sub === "budget") {
    const targetName = args[1];
    const amtRaw = args[2];
    if (!targetName || !amtRaw) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/ledger budget",
          title: "Set or Clear Ledger Budget",
          syntax: "/ledger budget <name> <amount|0>",
          examples: ["/ledger budget Doctor 25000", "/ledger budget Advocate 0"],
          note: "Use 0 to remove the budget bar and track all-time spend uncapped.",
        }),
      });
    }

    const tracker = await trackers.getByTag(targetName);
    if (!tracker) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Long-Term Ledger <code>${escapeHTML(targetName)}</code> not found. Create it with <code>/ledger new ${escapeHTML(targetName)}</code>.`,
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

    const prevBudgetPaise = tracker.target_budget_paise;
    await trackers.setBudget(tracker.id, budgetPaise);
    const summary = await trackers.getSummary(tracker.id, istYearMonth());
    const undoToken = await actions.stagePendingAction({
      actionType: "AUDIT_UNDO",
      actorTelegramId: actor.telegram_id,
      payload: {
        kind: "TRACKER_BUDGET",
        trackerId: tracker.id,
        prevBudgetPaise,
      },
      ttlSeconds: UNDO_TTL_SECONDS,
    });
    ctx.waitUntil(
      Promise.all([
        refreshTrackerPinnedDashboard(env, tg, ws, tracker.id),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TRACKER_BUDGET",
          actorUserId: actor.id,
          actorLabel,
          refType: "TRACKER",
          refId: String(tracker.id),
          details: `updated ${tracker.tag} budget to ${budgetPaise > 0 ? formatINR(budgetPaise) : "uncapped"}`,
          undoAction: { code: "ACT", ref: undoToken },
        }),
      ])
    );

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: summary
        ? renderTrackerDashboardCard(summary)
        : `Updated budget for <code>${escapeHTML(tracker.tag)}</code>.`,
      ...(summary ? { reply_markup: trackerDashboardKeyboard(summary.tracker, true) } : {}),
    });
  }

  // 4. /ledger <name> [expense...]
  const tracker = await trackers.getByTag(args[0]);
  if (!tracker) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: [
        `Long-Term Ledger <code>${escapeHTML(args[0])}</code> not found.`,
        `Create it anytime with <code>/ledger new ${escapeHTML(args[0])}</code> or run <code>/ledger</code> to see your list.`,
      ].join("\n"),
    });
  }

  const restBody = args.slice(1).join(" ").trim();

  // 4A. /ledger <name> -> View Ledger Lifetime Dashboard
  if (!restBody) {
    const summary = await trackers.getSummary(tracker.id, istYearMonth());
    if (!summary) return new Response("OK");
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderTrackerDashboardCard(summary),
      reply_markup: trackerDashboardKeyboard(summary.tracker, true),
    });
  }

  // 4B. /ledger <name> <bare_amount> -> Launch guided wizard Step 2 scoped to this ledger
  const bareAmount = parseBareAmountOnly(restBody);
  if (bareAmount !== null) {
    await startTransactionDraft({
      env,
      tg,
      chatId: msg.chat.id,
      threadId,
      actorTelegramId: msg.from!.id,
      scope: "PERSONAL",
      eventId: null,
      trackerId: tracker.id,
      scopeLabel: tracker.tag,
      initialAmountPaise: bareAmount,
      isEventGroup: false,
    });
    return new Response("OK");
  }

  // 4C. /ledger <name> <expense...> -> Direct one-line log into this ledger
  const parsed = parseExpenseString(restBody, { strictChatFilter: false });
  if (!parsed.isExpenseCandidate || parsed.isAmbiguous) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: `Try <code>/ledger ${escapeHTML(tracker.name)} 1500 consultation</code> or <code>/ledger ${escapeHTML(tracker.name)} 500</code>.`,
    });
  }

  const alreadyPaid = Boolean(parsed.alreadyPaid);
  const { txId } = await ledger.recordExpenseAtomic({
    eventId: null,
    trackerId: tracker.id,
    paidByParticipantId: null,
    createdByUserId: actor.id,
    paymentSource: "PERSONAL",
    paymentMethod: parsed.paymentMethod,
    amountPaise: parsed.amountPaise,
    category: parsed.category,
    description: parsed.description,
    isPersonal: true,
    alreadyPaid,
    expenseDate: parsed.expenseDate,
    splitParticipantIds: [],
    sourceChatId: String(msg.chat.id),
    sourceThreadId: threadId,
  });

  const sent = await tg.sendMessage({
    chat_id: msg.chat.id,
    message_thread_id: threadId,
    text: renderPersonalExpenseSlip({
      txId,
      amountPaise: parsed.amountPaise,
      category: parsed.category,
      description: parsed.description,
      paymentMethod: parsed.paymentMethod,
      expenseDate: parsed.expenseDate,
      hasReceipt: false,
      trackerTag: tracker.tag,
      alreadyPaid,
    }),
    reply_markup: personalSlipKeyboard(txId, parsed.paymentMethod, null, tracker.tag, alreadyPaid),
    silent: true,
  });

  ctx.waitUntil(
    (async () => {
      if (sent.ok && sent.result?.message_id) {
        await ledger.setTransactionMessages(txId, sent.result.message_id);
      }
      const savedTx = await ledger.getTransaction(txId);
      if (savedTx) {
        await syncPersonalTxTopicMirror({
          env,
          tg,
          ws,
          tx: savedTx,
          targetTracker: tracker,
        }).catch(() => undefined);
      }
      await Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        refreshTrackerPinnedDashboard(env, tg, ws, tracker.id),
        tracker.include_in_monthly === 1
          ? checkAndAlertCategoryBudget({
              env,
              tg,
              ws,
              ownerUserId: actor.id,
              category: parsed.category,
              expenseDate: parsed.expenseDate,
            })
          : Promise.resolve(),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TX_CREATE",
          actorUserId: actor.id,
          actorLabel,
          refType: "TX",
          refId: txId,
          details: `logged ${txId} (${formatINR(parsed.amountPaise)}, ${parsed.description}, ${tracker.tag} · ${parsed.paymentMethod}${alreadyPaid ? " · Already Paid" : ""})`,
        }),
      ]);
    })()
  );

  return new Response("OK");
}
