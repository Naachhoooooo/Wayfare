import {
  LEDGER_PROMPT_TTL_SECONDS,
  SHORTFALL_TTL_SECONDS,
  UNDO_TTL_SECONDS,
} from "../config/constants";
import { ActionsRepo } from "../db/actions";
import { EventsRepo } from "../db/events";
import { LedgerRepo } from "../db/ledger";
import { MirrorsRepo } from "../db/mirrors";
import { trackerDisplayName, TrackersRepo } from "../db/trackers";
import { UsersRepo } from "../db/users";
import { parseLedgerMultiline } from "../domain/ledger-parser";
import { displayHandle, formatINR } from "../domain/money";
import { parseBareAmountOnly, parseExpenseString } from "../domain/parser";
import { logAuditEvent } from "../services/audit";
import {
  checkAndAlertCategoryBudget,
  refreshEventPinnedDashboards,
  refreshPinnedDashboard,
  refreshTrackerPinnedDashboard,
} from "../services/dashboard";
import { syncPersonalTxTopicMirror } from "../services/ledger-routing";
import { sendToEventGroupWithRecovery } from "../services/mirror";
import { getOwnerId } from "../services/security";
import { TelegramClient } from "../services/telegram";
import { startTransactionDraft } from "./drafts";
import { Env } from "../types/env";
import {
  EventMirrorRecord,
  EventRecord,
  KittyMethod,
  PersonalTrackerRecord,
  SplitMode,
  WorkspaceConfig,
} from "../types/domain";
import { TelegramMessage } from "../types/telegram";
import {
  renderCollabPendingAck,
  renderExpenseShortfallCard,
  renderLedgerImportPreviewCard,
  renderPersonalExpenseSlip,
  renderTrackerDashboardCard,
  renderTripExpenseSlip,
} from "../ui/cards";
import { escapeHTML, istYearMonth } from "../ui/html";
import {
  expenseShortfallKeyboard,
  ledgerImportConfirmKeyboard,
  personalSlipKeyboard,
  trackerDashboardKeyboard,
  tripSlipMirrorKeyboard,
  tripSlipOwnerKeyboard,
} from "../ui/keyboards";

export async function checkAndPromptExpenseShortfall(params: {
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
  event: EventRecord;
  txId: string;
  txAmountPaise: number;
  method: KittyMethod;
}): Promise<void> {
  const { env, tg, ws, event, txId, txAmountPaise, method } = params;
  if (!ws.supergroup_id) return;

  const ownerTgId = getOwnerId(env);
  if (!ownerTgId) return;

  const ledger = new LedgerRepo(env.DB);
  const summary = await ledger.getPoolSummary(event.id);
  if (!summary) return;

  const currentBucket = method === "CASH" ? summary.cashLeft : summary.upiLeft;
  if (currentBucket >= 0) return;

  const availableBefore = currentBucket + txAmountPaise;
  const shortfallPaise = Math.min(txAmountPaise, Math.abs(currentBucket));
  const kittyPortionPaise = Math.max(0, txAmountPaise - shortfallPaise);

  const actions = new ActionsRepo(env.DB);
  const token = await actions.stagePendingAction({
    prefix: "ACT",
    actionType: "SHORTFALL",
    actorTelegramId: ownerTgId,
    ttlSeconds: SHORTFALL_TTL_SECONDS,
    payload: {
      kind: "EXPENSE",
      eventId: event.id,
      txId,
      method,
      kittyPortionPaise,
      shortfallPaise,
    },
  });

  const custodianId = event.custodian_participant_id ?? 0;
  await tg.sendMessage({
    chat_id: ws.supergroup_id,
    message_thread_id: event.thread_id,
    text: renderExpenseShortfallCard({
      txId,
      method,
      txAmountPaise,
      availableBeforePaise: availableBefore,
      shortfallPaise,
    }),
    reply_markup: expenseShortfallKeyboard({
      token,
      shortfallPaise,
      custodianId,
      custodianName: summary.custodianName,
    }),
    silent: false, // Sounded prompt so owner resolves immediately if desired
  });
}

// Slashless natural logging — strictly Zone 1 (Owner Private Vault: Personal topic, DM, or #Event topic)
export async function handleExpenseMessage(
  msg: TelegramMessage,
  env: Env,
  tg: TelegramClient,
  ctx: ExecutionContext,
  ws: WorkspaceConfig
): Promise<Response> {
  if (!msg.from || !msg.text) return new Response("OK");

  const threadId = msg.message_thread_id;

  // Never parse expenses inside read-only utility topics
  if (
    threadId !== undefined &&
    (threadId === ws.topic_dashboard ||
      threadId === ws.topic_receipts ||
      threadId === ws.topic_audit_log ||
      threadId === ws.topic_reminders)
  ) {
    return new Response("OK");
  }

  const isPersonalTopic = msg.chat.type === "private" || (ws.topic_personal !== null && threadId === ws.topic_personal);
  const trackers = new TrackersRepo(env.DB);
  const threadTracker = !isPersonalTopic && threadId ? await trackers.getByThreadId(threadId) : null;

  // Bare amount (e.g. "450", "₹1.5k") launches Step 2 (Purpose) of the guided interactive wizard
  const bareAmountPaise = parseBareAmountOnly(msg.text);
  if (bareAmountPaise !== null) {
    if (isPersonalTopic || threadTracker) {
      await startTransactionDraft({
        env,
        tg,
        chatId: msg.chat.id,
        threadId,
        actorTelegramId: msg.from.id,
        scope: "PERSONAL",
        eventId: null,
        trackerId: threadTracker?.id ?? null,
        scopeLabel: threadTracker ? threadTracker.tag : "Personal",
        initialAmountPaise: bareAmountPaise,
        isEventGroup: false,
      });
      return new Response("OK");
    }
    if (threadId) {
      const evt = await new EventsRepo(env.DB).getByThreadId(threadId);
      if (!evt) return new Response("OK");
      await startTransactionDraft({
        env,
        tg,
        chatId: msg.chat.id,
        threadId,
        actorTelegramId: msg.from.id,
        scope: "EVENT",
        eventId: evt.id,
        scopeLabel: evt.tag,
        initialAmountPaise: bareAmountPaise,
        isEventGroup: false,
      });
      return new Response("OK");
    }
    return new Response("OK");
  }

  // Inside a linked Solo Ledger topic: support multi-line paste import, Clear expenses, Deposits, and dated Notes
  if (threadTracker) {
    const ledgerParsed = parseLedgerMultiline(msg.text);
    if (ledgerParsed.items.length >= 2) {
      const actions = new ActionsRepo(env.DB);
      const confirmToken = await actions.stagePendingAction({
        actionType: "LEDGER_IMPORT_CONFIRM",
        actorTelegramId: msg.from.id,
        payload: {
          trackerId: threadTracker.id,
          items: ledgerParsed.items,
          skippedLines: ledgerParsed.skippedLines,
          sourceChatId: String(msg.chat.id),
          sourceThreadId: threadId ?? null,
        },
        ttlSeconds: LEDGER_PROMPT_TTL_SECONDS,
      });
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderLedgerImportPreviewCard({
          tracker: threadTracker,
          items: ledgerParsed.items,
          skippedLines: ledgerParsed.skippedLines,
        }),
        reply_markup: ledgerImportConfirmKeyboard(confirmToken, ledgerParsed.items.length),
      });
    }

    if (ledgerParsed.items.length === 1) {
      const single = ledgerParsed.items[0];
      if (
        single.kind === "DEPOSIT" ||
        single.kind === "NOTE" ||
        single.status === "CLEARED" ||
        single.hasExplicitDate
      ) {
        const users = new UsersRepo(env.DB);
        const actions = new ActionsRepo(env.DB);
        const owner = await users.syncUser(msg.from);
        const ownerHandle = displayHandle(owner.username, owner.first_name);
        const displayName = trackerDisplayName(threadTracker);

        const saved = await trackers.batchImportItems({
          trackerId: threadTracker.id,
          createdByUserId: owner.id,
          items: [single],
          sourceChatId: String(msg.chat.id),
          sourceThreadId: threadId ?? null,
        });
        const undoToken = await actions.stagePendingAction({
          actionType: "AUDIT_UNDO",
          actorTelegramId: owner.telegram_id,
          payload: {
            kind: "TRACKER_IMPORT",
            trackerId: threadTracker.id,
            txIds: saved.txIds,
            itemIds: saved.itemIds,
          },
          ttlSeconds: UNDO_TTL_SECONDS,
        });
        const summary = await trackers.getSummary(threadTracker.id, istYearMonth());
        const detail =
          single.kind === "DEPOSIT"
            ? `added +${formatINR(single.amountPaise)} deposit (${single.description}) to ${displayName}`
            : single.kind === "NOTE"
              ? `added note (${single.description}) to ${displayName}`
              : `logged ${formatINR(single.amountPaise)} [${single.status === "CLEARED" ? "Cleared" : "Pending"}] (${single.description}) in ${displayName}`;

        ctx.waitUntil(
          Promise.all([
            threadTracker.include_in_monthly === 1 && single.kind === "EXPENSE"
              ? refreshPinnedDashboard(env, tg, ws)
              : Promise.resolve(),
            refreshTrackerPinnedDashboard(env, tg, ws, threadTracker.id),
            logAuditEvent({
              env,
              tg,
              ws,
              action: "TRACKER_IMPORT",
              actorUserId: owner.id,
              actorLabel: ownerHandle,
              refType: "TRACKER",
              refId: String(threadTracker.id),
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
          ...(summary ? { reply_markup: trackerDashboardKeyboard(summary.tracker, false) } : {}),
        });
      }
    }
  }

  const parsed = parseExpenseString(msg.text, { strictChatFilter: !isPersonalTopic && !threadTracker });

  if (!parsed.isExpenseCandidate) return new Response("OK");

  if (parsed.isAmbiguous) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: `<b>Couldn't Parse Expense</b>\nTry <code>shawarma 200</code>, <code>450 petrol</code>, <code>2 shawarma 240</code>, or <code>1.5k shoes upi</code>.`,
    });
  }

  const users = new UsersRepo(env.DB);
  const events = new EventsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);
  const mirrors = new MirrorsRepo(env.DB);

  const owner = await users.syncUser(msg.from);
  const ownerHandle = displayHandle(owner.username, owner.first_name);

  // Resolve scope: explicit #Tag (Event or Personal Tracker) > current #Tracker or #Event topic > Personal
  let targetEvent: EventRecord | null = null;
  let targetTracker: PersonalTrackerRecord | null = threadTracker;
  let isPersonal = isPersonalTopic || Boolean(threadTracker);

  if (parsed.tag) {
    targetEvent = await events.getByTag(parsed.tag);
    if (targetEvent) {
      isPersonal = false;
      targetTracker = null;
    } else {
      const taggedTracker = await trackers.getByTag(parsed.tag);
      if (taggedTracker) {
        isPersonal = true;
        targetTracker = taggedTracker;
      } else {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `<b>Event or Ledger Not Found</b>\nNo active event or long-term ledger matched <code>${escapeHTML(parsed.tag)}</code>. Create a topic starting with <code>${escapeHTML(parsed.tag)}</code> or run <code>/ledger new ${escapeHTML(parsed.tag.replace(/^#/, ""))}</code>.`,
        });
      }
    }
  } else if (!isPersonalTopic && !threadTracker && threadId) {
    targetEvent = await events.getByThreadId(threadId);
    if (!targetEvent) return new Response("OK");
    isPersonal = false;
  }

  // Personal (or Personal Tracker) expense path
  if (isPersonal || !targetEvent) {
    const alreadyPaid = Boolean(parsed.alreadyPaid);
    const { txId } = await ledger.recordExpenseAtomic({
      eventId: null,
      trackerId: targetTracker?.id ?? null,
      paidByParticipantId: null,
      createdByUserId: owner.id,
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
        trackerTag: targetTracker?.tag ?? null,
        alreadyPaid,
      }),
      reply_markup: personalSlipKeyboard(
        txId,
        parsed.paymentMethod,
        null,
        targetTracker?.tag ?? null,
        alreadyPaid
      ),
      silent: true,
    });

    const shouldCheckMonthlyBudget = !targetTracker || targetTracker.include_in_monthly === 1;
    const scopeAuditLabel = targetTracker ? targetTracker.tag : "Personal";

    ctx.waitUntil(
      (async () => {
        if (sent.ok && sent.result?.message_id) {
          await ledger.setTransactionMessages(txId, sent.result.message_id);
        }
        if (targetTracker?.thread_id) {
          const savedTx = await ledger.getTransaction(txId);
          if (savedTx) {
            await syncPersonalTxTopicMirror({
              env,
              tg,
              ws,
              tx: savedTx,
              targetTracker,
              previousMirrorMessageId: null,
            });
          }
        }
        await Promise.all([
          refreshPinnedDashboard(env, tg, ws),
          targetTracker
            ? refreshTrackerPinnedDashboard(env, tg, ws, targetTracker.id)
            : Promise.resolve(),
          shouldCheckMonthlyBudget
            ? checkAndAlertCategoryBudget({
                env,
                tg,
                ws,
                ownerUserId: owner.id,
                category: parsed.category,
                expenseDate: parsed.expenseDate,
              })
            : Promise.resolve(),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "TX_CREATE",
            actorUserId: owner.id,
            actorLabel: ownerHandle,
            refType: "TX",
            refId: txId,
            details: `logged ${txId} (${formatINR(parsed.amountPaise)}, ${parsed.description}, ${scopeAuditLabel} · ${parsed.paymentMethod}${alreadyPaid ? " · Already Paid" : ""})`,
          }),
        ]);
      })()
    );

    return new Response("OK");
  }

  // Trip expense path (Owner private #Event topic)
  const ownerParticipant = await events.ensureUserParticipant(targetEvent.id, owner);

  // Resolve payer (by:alias / @alias paid -> default Owner)
  let payer = ownerParticipant;
  if (parsed.payerAlias) {
    const found = await events.findParticipantByAliasOrName(targetEvent.id, parsed.payerAlias);
    if (!found) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `<b>Member Not Found</b>\nNo participant matched <code>${escapeHTML(parsed.payerAlias)}</code> in <code>${escapeHTML(targetEvent.tag)}</code>. Add them with <code>/member add ${escapeHTML(parsed.payerAlias)}</code>.`,
      });
    }
    payer = found;
  }

  // Resolve split participants
  let splitIds: number[] = [];
  if (parsed.targetAliases.length > 0) {
    const resolved = await events.findParticipantsByAliases(targetEvent.id, parsed.targetAliases);
    const resolvedAliasSet = new Set(resolved.map((p) => p.alias));
    const missing = parsed.targetAliases.filter((a) => !resolvedAliasSet.has(a));
    if (missing.length > 0) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: `<b>Unknown Member</b>\n${escapeHTML(missing.map((m) => `@${m}`).join(", "))} not in <code>${escapeHTML(targetEvent.tag)}</code>. Add with <code>/member add ...</code>.`,
      });
    }
    const idSet = new Set<number>(resolved.map((p) => p.id));
    if (!parsed.excludePayer) idSet.add(payer.id);
    splitIds = [...idSet];
  } else {
    const allMembers = await events.listActiveParticipants(targetEvent.id);
    splitIds = allMembers.map((m) => m.id);
    if (!splitIds.includes(payer.id)) splitIds.push(payer.id);
  }

  const effectiveMethod = parsed.paymentSource === "KITTY" && parsed.paymentMethod === "CARD" ? "UPI" : parsed.paymentMethod;
  const splitMode: SplitMode = parsed.targetAliases.length > 0 || parsed.excludePayer ? "CUSTOM" : "ALL";

  const { txId, splits } = await ledger.recordExpenseAtomic({
    eventId: targetEvent.id,
    paidByParticipantId: payer.id,
    createdByUserId: owner.id,
    paymentSource: parsed.paymentSource,
    paymentMethod: effectiveMethod,
    amountPaise: parsed.amountPaise,
    category: parsed.category,
    description: parsed.description,
    isPersonal: false,
    splitMode,
    expenseDate: parsed.expenseDate,
    approvalStatus: "APPROVED",
    splitParticipantIds: splitIds,
    sourceChatId: String(msg.chat.id),
    sourceThreadId: targetEvent.thread_id,
  });

  const splitAmounts = splits.map((s) => s.amountPaise);
  const slipText = renderTripExpenseSlip({
    txId,
    amountPaise: parsed.amountPaise,
    category: parsed.category,
    description: parsed.description,
    payerLabel: payer.display_name,
    eventTag: targetEvent.tag,
    paymentSource: parsed.paymentSource,
    paymentMethod: effectiveMethod,
    splitAmountsPaise: splitAmounts,
    hasReceipt: false,
  });

  const sent = await tg.sendMessage({
    chat_id: ws.supergroup_id || msg.chat.id,
    message_thread_id: targetEvent.thread_id,
    text: slipText,
    reply_markup: tripSlipOwnerKeyboard({
      txId,
      payerLabel: payer.display_name,
      paymentSource: parsed.paymentSource,
      paymentMethod: effectiveMethod,
    }),
    silent: true,
  });

  const mirror = await mirrors.getByEventId(targetEvent.id);
  ctx.waitUntil(
    (async () => {
      let mirrorMsgId: number | null = null;
      if (mirror) {
        const mSent = await sendToEventGroupWithRecovery({
          env,
          tg,
          ws,
          mirror,
          text: renderTripExpenseSlip({
            txId,
            amountPaise: parsed.amountPaise,
            category: parsed.category,
            description: parsed.description,
            payerLabel: payer.display_name,
            eventTag: targetEvent!.tag,
            paymentSource: parsed.paymentSource,
            paymentMethod: effectiveMethod,
            splitAmountsPaise: splitAmounts,
            hasReceipt: false,
            forEventGroup: true,
          }),
          replyMarkup: tripSlipMirrorKeyboard({
            txId,
            hasReceipt: false,
            paymentSource: parsed.paymentSource,
            paymentMethod: effectiveMethod,
            canRequestEdit: mirror.mode === "COLLAB" && mirror.is_paused !== 1,
          }),
          silent: true,
        });
        if (mSent.ok && mSent.result?.message_id) mirrorMsgId = mSent.result.message_id;
      }

      await ledger.setTransactionMessages(txId, sent.result?.message_id ?? null, mirrorMsgId);

      const tasks: Promise<unknown>[] = [
        refreshPinnedDashboard(env, tg, ws),
        refreshEventPinnedDashboards(env, tg, ws, targetEvent!.id),
        checkAndAlertCategoryBudget({
          env,
          tg,
          ws,
          ownerUserId: owner.id,
          category: parsed.category,
          expenseDate: parsed.expenseDate,
        }),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TX_CREATE",
          actorUserId: owner.id,
          actorLabel: ownerHandle,
          refType: "TX",
          refId: txId,
          details: `logged ${txId} (${formatINR(parsed.amountPaise)}, ${parsed.description}, ${targetEvent!.tag})`,
        }),
      ];

      if (parsed.paymentSource === "KITTY") {
        tasks.push(
          checkAndPromptExpenseShortfall({
            env,
            tg,
            ws,
            event: targetEvent!,
            txId,
            txAmountPaise: parsed.amountPaise,
            method: effectiveMethod === "CASH" ? "CASH" : "UPI",
          })
        );
      }
      await Promise.all(tasks);
    })()
  );

  return new Response("OK");
}

// /add inside Event Group Chat (Collab Verification Gate for friends; Instant Auto-Approve for Owner)
export async function handleEventGroupAddCommand(params: {
  msg: TelegramMessage;
  body: string;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  mirror: EventMirrorRecord;
  isOwnerActor: boolean;
}): Promise<Response> {
  const { msg, body, env, tg, ctx, ws, mirror, isOwnerActor } = params;
  if (!msg.from) return new Response("OK");

  if (!isOwnerActor && mirror.is_paused === 1) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      text: `<i>Mirror sync is currently paused by the Event Manager.</i>`,
    });
  }

  if (!isOwnerActor && mirror.mode !== "COLLAB") {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      text: `<i>Event Manager Only mode is active. Only the Event Manager can log expenses right now.</i>`,
    });
  }

  const trimmedBody = body.trim();
  const bareAmountPaise = trimmedBody ? parseBareAmountOnly(trimmedBody) : null;

  // Bare "/add" or "/add 450" launches the unified guided wizard directly in the Event Group
  if (!trimmedBody || bareAmountPaise !== null) {
    const events = new EventsRepo(env.DB);
    const event = await events.getById(mirror.event_id);
    if (!event) return new Response("OK");
    await startTransactionDraft({
      env,
      tg,
      chatId: msg.chat.id,
      threadId: msg.message_thread_id,
      actorTelegramId: msg.from.id,
      scope: "EVENT",
      eventId: event.id,
      scopeLabel: event.tag,
      initialAmountPaise: bareAmountPaise,
      isEventGroup: true,
    });
    return new Response("OK");
  }

  const parsed = parseExpenseString(trimmedBody, { strictChatFilter: false });
  if (!parsed.isExpenseCandidate || parsed.isAmbiguous) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      text: `Syntax: <code>/add</code> (guided), <code>/add 1200 dinner</code>, or <code>/add 500 fuel @jo @viz</code>`,
    });
  }

  const users = new UsersRepo(env.DB);
  const events = new EventsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);

  const event = await events.getById(mirror.event_id);
  if (!event || !ws.supergroup_id) return new Response("OK");

  const actorUser = await users.syncUser(msg.from);
  const actorParticipant = isOwnerActor
    ? await events.ensureUserParticipant(event.id, actorUser)
    : await events.ensurePendingUserParticipant(event.id, actorUser);

  let payer = actorParticipant;
  if (parsed.payerAlias) {
    const found = await events.findParticipantByAliasOrName(event.id, parsed.payerAlias);
    if (!found) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        text: `Member <code>${escapeHTML(parsed.payerAlias)}</code> not found in ${escapeHTML(event.tag)}. Ask the Event Manager to add them with <code>/member add ${escapeHTML(parsed.payerAlias)}</code>.`,
      });
    }
    payer = found;
  }

  let splitIds: number[] = [];
  if (parsed.targetAliases.length > 0) {
    const missingAliases: string[] = [];
    const idSet = new Set<number>();
    for (const alias of parsed.targetAliases) {
      const match = await events.findParticipantByAliasOrName(event.id, alias);
      if (!match) {
        missingAliases.push(alias);
      } else {
        idSet.add(match.id);
      }
    }
    if (missingAliases.length > 0) {
      const missingText = missingAliases.map((a) => `<code>${escapeHTML(a)}</code>`).join(", ");
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        text: `Member${missingAliases.length === 1 ? "" : "s"} ${missingText} not found in ${escapeHTML(event.tag)}.`,
      });
    }
    if (!parsed.excludePayer) idSet.add(payer.id);
    splitIds = [...idSet];
  }
  if (splitIds.length === 0) {
    const all = await events.listActiveParticipants(event.id);
    splitIds = all.map((m) => m.id);
    if (!splitIds.includes(payer.id)) splitIds.push(payer.id);
  }

  const effectiveMethod = parsed.paymentSource === "KITTY" && parsed.paymentMethod === "CARD" ? "UPI" : parsed.paymentMethod;
  const approvalStatus = isOwnerActor ? "APPROVED" : "PENDING";
  const splitMode: SplitMode =
    (parsed.targetAliases.length > 0 && splitIds.length > 0) || parsed.excludePayer ? "CUSTOM" : "ALL";

  const { txId, splits } = await ledger.recordExpenseAtomic({
    eventId: event.id,
    paidByParticipantId: payer.id,
    createdByUserId: actorUser.id,
    paymentSource: parsed.paymentSource,
    paymentMethod: effectiveMethod,
    amountPaise: parsed.amountPaise,
    category: parsed.category,
    description: parsed.description,
    isPersonal: false,
    splitMode,
    expenseDate: parsed.expenseDate,
    approvalStatus,
    splitParticipantIds: splitIds,
    sourceChatId: ws.supergroup_id,
    sourceThreadId: event.thread_id,
  });

  const splitAmounts = splits.map((s) => s.amountPaise);

  if (isOwnerActor) {
    // Owner fast-track: auto-approved, post full slip in Event Group AND private #Event topic
    const mirrorSent = await tg.sendMessage({
      chat_id: msg.chat.id,
      text: renderTripExpenseSlip({
        txId,
        amountPaise: parsed.amountPaise,
        category: parsed.category,
        description: parsed.description,
        payerLabel: payer.display_name,
        eventTag: event.tag,
        paymentSource: parsed.paymentSource,
        paymentMethod: effectiveMethod,
        splitAmountsPaise: splitAmounts,
        hasReceipt: false,
        forEventGroup: true,
      }),
      reply_markup: tripSlipMirrorKeyboard({
        txId,
        hasReceipt: false,
        paymentSource: parsed.paymentSource,
        paymentMethod: effectiveMethod,
        canRequestEdit: mirror.mode === "COLLAB" && mirror.is_paused !== 1,
      }),
      silent: true,
    });

    const privSent = await tg.sendMessage({
      chat_id: ws.supergroup_id,
      message_thread_id: event.thread_id,
      text: renderTripExpenseSlip({
        txId,
        amountPaise: parsed.amountPaise,
        category: parsed.category,
        description: parsed.description,
        payerLabel: payer.display_name,
        eventTag: event.tag,
        paymentSource: parsed.paymentSource,
        paymentMethod: effectiveMethod,
        splitAmountsPaise: splitAmounts,
        hasReceipt: false,
      }),
      reply_markup: tripSlipOwnerKeyboard({
        txId,
        payerLabel: payer.display_name,
        paymentSource: parsed.paymentSource,
        paymentMethod: effectiveMethod,
      }),
      silent: true,
    });

    ctx.waitUntil(
      (async () => {
        await ledger.setTransactionMessages(txId, privSent.result?.message_id ?? null, mirrorSent.result?.message_id ?? null);
        await Promise.all([
          refreshPinnedDashboard(env, tg, ws),
          refreshEventPinnedDashboards(env, tg, ws, event.id),
        ]);
        await logAuditEvent({
          env,
          tg,
          ws,
          action: "TX_CREATE",
          actorUserId: actorUser.id,
          actorLabel: actorParticipant.display_name,
          refType: "TX",
          refId: txId,
          details: `logged ${txId} (${formatINR(parsed.amountPaise)}, ${parsed.description}, ${event.tag}) via Event Group`,
        });
        if (parsed.paymentSource === "KITTY") {
          await checkAndPromptExpenseShortfall({
            env,
            tg,
            ws,
            event,
            txId,
            txAmountPaise: parsed.amountPaise,
            method: effectiveMethod === "CASH" ? "CASH" : "UPI",
          });
        }
      })()
    );
    return new Response("OK");
  }

  // Friend Collab Submission -> Pending Ack in Event Group (with Split Details + Undo own) + Sounded Verification Card (M40) in Private #Event Topic
  const ackSent = await tg.sendMessage({
    chat_id: msg.chat.id,
    text: renderCollabPendingAck({
      txId,
      amountPaise: parsed.amountPaise,
      description: parsed.description,
      submitterLabel: actorParticipant.display_name,
    }),
    reply_markup: tripSlipMirrorKeyboard({
      txId,
      hasReceipt: false,
      pendingApproval: true,
    }),
    silent: true,
  });

  const verifySent = await tg.sendMessage({
    chat_id: ws.supergroup_id,
    message_thread_id: event.thread_id,
    text: renderTripExpenseSlip({
      txId,
      amountPaise: parsed.amountPaise,
      category: parsed.category,
      description: parsed.description,
      payerLabel: payer.display_name,
      eventTag: event.tag,
      paymentSource: parsed.paymentSource,
      paymentMethod: effectiveMethod,
      splitAmountsPaise: splitAmounts,
      hasReceipt: false,
      pendingSubmitter: actorParticipant.display_name,
    }),
    reply_markup: tripSlipOwnerKeyboard({
      txId,
      payerLabel: payer.display_name,
      paymentSource: parsed.paymentSource,
      paymentMethod: effectiveMethod,
      pendingApproval: true,
    }),
    silent: false, // Sounded verification alert for Owner
  });

  ctx.waitUntil(
    ledger.setTransactionMessages(txId, verifySent.result?.message_id ?? null, ackSent.result?.message_id ?? null)
  );
  return new Response("OK");
}
