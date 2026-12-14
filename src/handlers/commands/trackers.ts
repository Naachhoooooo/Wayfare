// Running Casebook Ledgers Command Handler (/ledger)
// Supports multi-word ledger names ("Ajay Advocate"), standalone-by-default isolation,
// single-line natural text (expenses, Clear, Deposits, custom dates, dated Notes),
// and multi-line paste import with confirmation preview.

import {
  LEDGER_PROMPT_TTL_SECONDS,
  TOPIC_COLORS,
  UNDO_TTL_SECONDS,
} from "../../config/constants";
import { normalizeTrackerTag, trackerDisplayName } from "../../db/trackers";
import { parseLedgerMultiline } from "../../domain/ledger-parser";
import { formatINR, parseRupeesToPaise } from "../../domain/money";
import { parseBareAmountOnly } from "../../domain/parser";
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
  renderLedgerImportPreviewCard,
  renderPersonalExpenseSlip,
  renderTrackerCreatedCard,
  renderTrackerDashboardCard,
  renderTrackersOverviewCard,
} from "../../ui/cards";
import { escapeHTML, istYearMonth } from "../../ui/html";
import {
  ledgerImportConfirmKeyboard,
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

  // 1. /ledger (no args) -> Overview of all active Running Ledgers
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

  // 2. /ledger new <multi-word name> [budget]
  if (sub === "new" || sub === "create" || sub === "add") {
    const rest = args.slice(1);
    if (rest.length === 0) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/ledger new",
          title: "Create a Running Ledger",
          syntax: "/ledger new <name> [budget]",
          examples: [
            "/ledger new Ajay Advocate",
            "/ledger new Doctor",
            "/ledger new Home Renovation 200000",
          ],
          note: "Creates a standalone ledger (not linked to Monthly Balance until you toggle Link Balance: On).",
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

    const rawName = nameParts.join(" ").replace(/^#+/, "").trim();
    const { tag } = normalizeTrackerTag(rawName);
    const existing = await trackers.getByTag(tag, true);

    let soloThreadId: number | null = existing?.thread_id ?? null;
    if (!soloThreadId && ws.supergroup_id) {
      const topicRes = await tg
        .createForumTopic(ws.supergroup_id, rawName, TOPIC_COLORS.GREEN)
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
    const displayName = trackerDisplayName(created);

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
          details: `created standalone ledger ${displayName}${budgetPaise > 0 ? ` (budget ${formatINR(budgetPaise)})` : ""}`,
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

  // 3. /ledger budget <multi-word name> <amount|0>
  if (sub === "budget") {
    if (args.length < 3) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/ledger budget",
          title: "Set or Clear Ledger Budget",
          syntax: "/ledger budget <name> <amount|0>",
          examples: [
            "/ledger budget Ajay Advocate 100000",
            "/ledger budget Doctor 25000",
            "/ledger budget Ajay Advocate 0",
          ],
          note: "Use 0 to remove the budget bar and track all-time spend uncapped.",
        }),
      });
    }

    const amtRaw = args[args.length - 1];
    const targetName = args.slice(1, -1).join(" ").trim();
    const tracker = await trackers.getByTag(targetName);
    if (!tracker) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `Ledger <code>${escapeHTML(targetName)}</code> not found. Create it with <code>/ledger new ${escapeHTML(targetName)}</code>.`,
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
    const displayName = trackerDisplayName(tracker);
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
        tracker.thread_id
          ? refreshTrackerPinnedDashboard(env, tg, ws, tracker.id)
          : Promise.resolve(),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TRACKER_BUDGET",
          actorUserId: actor.id,
          actorLabel,
          refType: "TRACKER",
          refId: String(tracker.id),
          details: `updated ${displayName} budget to ${budgetPaise > 0 ? formatINR(budgetPaise) : "uncapped"}`,
          undoAction: { code: "ACT", ref: undoToken },
        }),
      ])
    );

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: summary
        ? renderTrackerDashboardCard(summary)
        : `Updated budget for <code>${escapeHTML(displayName)}</code>.`,
      ...(summary ? { reply_markup: trackerDashboardKeyboard(summary.tracker, true) } : {}),
    });
  }

  // 4. /ledger <multi-word name> [expense | Clear ... | Deposited ... | Note | multi-line paste]
  // Preserve line breaks when the owner pastes multiple lines right after `/ledger <name>`
  const rawText = (msg.text || "").trim();
  const rawLines = rawText.split(/\r?\n/);
  const firstLineTokens = rawLines[0].trim().split(/\s+/).slice(1);
  const tailLines = rawLines.slice(1).join("\n").trim();

  const prefixMatch = await trackers.findByArgsPrefix(firstLineTokens);
  if (!prefixMatch) {
    const candidateName = firstLineTokens.join(" ").trim() || args[0];
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: [
        `Ledger <code>${escapeHTML(candidateName)}</code> not found.`,
        `Create it anytime with <code>/ledger new ${escapeHTML(candidateName)}</code> or run <code>/ledger</code> to see your list.`,
      ].join("\n"),
    });
  }

  const { tracker, consumedWords } = prefixMatch;
  const displayName = trackerDisplayName(tracker);
  const firstLineRest = firstLineTokens.slice(consumedWords).join(" ").trim();
  const restBody = [firstLineRest, tailLines].filter(Boolean).join("\n").trim();

  // 4A. /ledger <name> -> View Running Ledger Dashboard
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
  if (!restBody.includes("\n")) {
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
        scopeLabel: displayName,
        initialAmountPaise: bareAmount,
        isEventGroup: false,
      });
      return new Response("OK");
    }
  }

  // 4C. Parse single or multi-line entries (Expenses, Clear, Deposits, dated Notes)
  const parsed = parseLedgerMultiline(restBody);
  if (parsed.items.length === 0) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: [
        `Could not parse entry for <b>${escapeHTML(displayName)}</b>.`,
        `Try:`,
        `• <code>/ledger ${escapeHTML(displayName)} 4500 Clerk Fee on 19 Oct 2025</code>`,
        `• <code>/ledger ${escapeHTML(displayName)} Clear 25000 Clerk Fee</code>`,
        `• <code>/ledger ${escapeHTML(displayName)} 50000 Deposited by Mom</code>`,
        `• <code>/ledger ${escapeHTML(displayName)} 16 Sept 2025 Kochi Train</code>`,
      ].join("\n"),
    });
  }

  // 4D. Multi-line paste (2+ items) -> confirmation preview card
  if (parsed.items.length >= 2) {
    const confirmToken = await actions.stagePendingAction({
      actionType: "LEDGER_IMPORT_CONFIRM",
      actorTelegramId: actor.telegram_id,
      payload: {
        trackerId: tracker.id,
        items: parsed.items,
        skippedLines: parsed.skippedLines,
        sourceChatId: String(msg.chat.id),
        sourceThreadId: threadId ?? null,
      },
      ttlSeconds: LEDGER_PROMPT_TTL_SECONDS,
    });
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderLedgerImportPreviewCard({
        tracker,
        items: parsed.items,
        skippedLines: parsed.skippedLines,
      }),
      reply_markup: ledgerImportConfirmKeyboard(confirmToken, parsed.items.length),
    });
  }

  const single = parsed.items[0];

  // 4E. Single Deposit, Note, or Cleared Expense -> save atomically and show updated ledger dashboard
  if (single.kind !== "EXPENSE" || single.status === "CLEARED") {
    const saved = await trackers.batchImportItems({
      trackerId: tracker.id,
      createdByUserId: actor.id,
      items: [single],
      sourceChatId: String(msg.chat.id),
      sourceThreadId: threadId ?? null,
    });
    const undoToken = await actions.stagePendingAction({
      actionType: "AUDIT_UNDO",
      actorTelegramId: actor.telegram_id,
      payload: {
        kind: "TRACKER_IMPORT",
        trackerId: tracker.id,
        txIds: saved.txIds,
        itemIds: saved.itemIds,
      },
      ttlSeconds: UNDO_TTL_SECONDS,
    });
    const summary = await trackers.getSummary(tracker.id, istYearMonth());
    const detail =
      single.kind === "DEPOSIT"
        ? `added +${formatINR(single.amountPaise)} deposit (${single.description}) to ${displayName}`
        : single.kind === "NOTE"
          ? `added note (${single.description}) to ${displayName}`
          : `logged ${formatINR(single.amountPaise)} [Cleared] (${single.description}) in ${displayName}`;

    ctx.waitUntil(
      Promise.all([
        tracker.include_in_monthly === 1 && single.kind === "EXPENSE"
          ? refreshPinnedDashboard(env, tg, ws)
          : Promise.resolve(),
        tracker.thread_id
          ? refreshTrackerPinnedDashboard(env, tg, ws, tracker.id)
          : Promise.resolve(),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TRACKER_IMPORT",
          actorUserId: actor.id,
          actorLabel,
          refType: "TRACKER",
          refId: String(tracker.id),
          details: detail,
          undoAction: { code: "ACT", ref: undoToken },
        }),
      ])
    );

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: summary
        ? renderTrackerDashboardCard(summary)
        : `Saved to <b>${escapeHTML(displayName)}</b>.`,
      ...(summary ? { reply_markup: trackerDashboardKeyboard(summary.tracker, true) } : {}),
    });
  }

  // 4F. Standard single pending expense -> record with interactive slip & topic mirror
  const { txId } = await ledger.recordExpenseAtomic({
    eventId: null,
    trackerId: tracker.id,
    paidByParticipantId: null,
    createdByUserId: actor.id,
    paymentSource: "PERSONAL",
    paymentMethod: single.paymentMethod,
    amountPaise: single.amountPaise,
    category: single.category,
    description: single.description,
    isPersonal: true,
    alreadyPaid: false,
    expenseDate: single.entryDate,
    splitParticipantIds: [],
    sourceChatId: String(msg.chat.id),
    sourceThreadId: threadId,
  });

  const sent = await tg.sendMessage({
    chat_id: msg.chat.id,
    message_thread_id: threadId,
    text: renderPersonalExpenseSlip({
      txId,
      amountPaise: single.amountPaise,
      category: single.category,
      description: single.description,
      paymentMethod: single.paymentMethod,
      expenseDate: single.entryDate,
      hasReceipt: false,
      trackerTag: displayName,
      alreadyPaid: false,
    }),
    reply_markup: personalSlipKeyboard(txId, single.paymentMethod, null, displayName, false),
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
        tracker.include_in_monthly === 1 ? refreshPinnedDashboard(env, tg, ws) : Promise.resolve(),
        tracker.thread_id
          ? refreshTrackerPinnedDashboard(env, tg, ws, tracker.id)
          : Promise.resolve(),
        tracker.include_in_monthly === 1
          ? checkAndAlertCategoryBudget({
              env,
              tg,
              ws,
              ownerUserId: actor.id,
              category: single.category,
              expenseDate: single.entryDate,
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
          details: `logged ${txId} (${formatINR(single.amountPaise)}, ${single.description}, ${displayName} · ${single.paymentMethod})`,
        }),
      ]);
    })()
  );

  return new Response("OK");
}
