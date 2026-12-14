// Guided Interactive 3-Step Transaction Recording Flow
// Step 1: Amount -> Step 2: Purpose -> Step 3: Optional Payment Method -> Final Slip with Undo.
// Edits a single live bot card in place across DM, Personal topic, #Event topics, and Event Groups
// while keeping user text replies visible.

import { inferCategory, isValidCategory } from "../config/categories";
import { CB } from "../config/constants";
import { DraftsRepo } from "../db/drafts";
import { EventsRepo } from "../db/events";
import { LedgerRepo } from "../db/ledger";
import { MirrorsRepo } from "../db/mirrors";
import { TrackersRepo } from "../db/trackers";
import { UsersRepo } from "../db/users";
import { displayHandle, formatINR, parseRupeesToPaise } from "../domain/money";
import { logAuditEvent } from "../services/audit";
import {
  checkAndAlertCategoryBudget,
  refreshEventPinnedDashboards,
  refreshPinnedDashboard,
  refreshTrackerPinnedDashboard,
} from "../services/dashboard";
import { syncPersonalTxTopicMirror } from "../services/ledger-routing";
import { sendToEventGroupWithRecovery } from "../services/mirror";
import { isOwner } from "../services/security";
import { TelegramClient } from "../services/telegram";
import { Env } from "../types/env";
import {
  Category,
  DraftScope,
  EventMirrorRecord,
  PaymentMethod,
  PaymentSource,
  PersonalTrackerRecord,
  TxDraftRecord,
  UserRecord,
  WorkspaceConfig,
} from "../types/domain";
import { TelegramCallbackQuery, TelegramMessage } from "../types/telegram";
import {
  renderCollabPendingAck,
  renderPersonalExpenseSlip,
  renderTripExpenseSlip,
  renderTxDraftCard,
} from "../ui/cards";
import { escapeHTML, istDateString } from "../ui/html";
import {
  personalSlipKeyboard,
  tripSlipMirrorKeyboard,
  tripSlipOwnerKeyboard,
  txDraftAmountKeyboard,
  txDraftLedgerPickerKeyboard,
  txDraftMethodKeyboard,
  txDraftPurposeKeyboard,
} from "../ui/keyboards";
import { checkAndPromptExpenseShortfall } from "./expenses";

function summarizeCommitError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "unknown error");
  const clean = raw.replace(/\s+/g, " ").trim();
  return clean.length > 120 ? `${clean.slice(0, 117)}...` : clean;
}

function formatSaveFailureAlert(err: unknown, ownerActor: boolean): string {
  if (!ownerActor) return "Could not save right now — please tap again.";
  const reason = summarizeCommitError(err);
  const full = `Could not save right now — please tap again.\n(${reason})`;
  return full.length > 195 ? `${full.slice(0, 192)}...` : full;
}

async function buildDraftPresentation(
  env: Env,
  draft: TxDraftRecord
): Promise<{
  scopeLabel: string;
  ledgerTag: string | null;
  replyMarkup: ReturnType<typeof txDraftAmountKeyboard>;
}> {
  if (draft.scope === "EVENT" && draft.event_id) {
    const evt = await new EventsRepo(env.DB).getById(draft.event_id);
    const scopeLabel = evt ? evt.tag : "#Event";
    const replyMarkup =
      draft.step === "AMOUNT"
        ? txDraftAmountKeyboard(draft.token)
        : draft.step === "PURPOSE"
          ? txDraftPurposeKeyboard(draft.token)
          : txDraftMethodKeyboard(draft.token, draft.scope);
    return { scopeLabel, ledgerTag: null, replyMarkup };
  }

  const trackersRepo = new TrackersRepo(env.DB);
  if (draft.step === "METHOD") {
    const activeTrackers = await trackersRepo.listActive();
    let selected: PersonalTrackerRecord | null = draft.tracker_id
      ? (activeTrackers.find((t) => t.id === draft.tracker_id) ?? null)
      : null;
    if (!selected && draft.tracker_id) {
      selected = await trackersRepo.getById(draft.tracker_id, true);
    }
    const ledgerTag = selected ? selected.tag : null;
    const scopeLabel = ledgerTag ?? "Personal";
    const showLedgerButton = activeTrackers.length > 0 || Boolean(ledgerTag);
    const alreadyPaid = Number(draft.already_paid ?? 0) === 1;
    return {
      scopeLabel,
      ledgerTag,
      replyMarkup: txDraftMethodKeyboard(draft.token, draft.scope, {
        currentLedgerTag: ledgerTag,
        showLedgerButton,
        alreadyPaid,
      }),
    };
  }

  const tracker = draft.tracker_id ? await trackersRepo.getById(draft.tracker_id, true) : null;
  const ledgerTag = tracker ? tracker.tag : null;
  const scopeLabel = ledgerTag ?? "Personal";
  const replyMarkup =
    draft.step === "AMOUNT"
      ? txDraftAmountKeyboard(draft.token)
      : txDraftPurposeKeyboard(draft.token);
  return { scopeLabel, ledgerTag, replyMarkup };
}

function parseMethodCode(
  code: string,
  scope: DraftScope
): { paymentSource: PaymentSource; paymentMethod: PaymentMethod } | null {
  switch (code) {
    case "PU":
      return { paymentSource: "PERSONAL", paymentMethod: "UPI" };
    case "PC":
      return { paymentSource: "PERSONAL", paymentMethod: "CASH" };
    case "PD":
      return { paymentSource: "PERSONAL", paymentMethod: scope === "EVENT" ? "UPI" : "CARD" };
    case "KU":
      return scope === "EVENT"
        ? { paymentSource: "KITTY", paymentMethod: "UPI" }
        : { paymentSource: "PERSONAL", paymentMethod: "UPI" };
    case "KC":
      return scope === "EVENT"
        ? { paymentSource: "KITTY", paymentMethod: "CASH" }
        : { paymentSource: "PERSONAL", paymentMethod: "CASH" };
    default:
      return null;
  }
}

function parseMethodFromText(
  raw: string,
  scope: DraftScope
): { paymentSource: PaymentSource; paymentMethod: PaymentMethod } | null {
  const norm = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (norm === "skip" || norm === "default" || norm === "save" || norm === "ok" || norm === "done") {
    return { paymentSource: "PERSONAL", paymentMethod: "UPI" };
  }
  if (scope === "EVENT") {
    if (norm === "pool" || norm === "pool upi" || norm === "kitty" || norm === "kitty upi") {
      return { paymentSource: "KITTY", paymentMethod: "UPI" };
    }
    if (norm === "pool cash" || norm === "kitty cash") {
      return { paymentSource: "KITTY", paymentMethod: "CASH" };
    }
    if (norm === "cash" || norm === "pocket cash") {
      return { paymentSource: "PERSONAL", paymentMethod: "CASH" };
    }
    if (norm === "upi" || norm === "pocket" || norm === "pocket upi" || norm === "gpay" || norm === "phonepe" || norm === "paytm") {
      return { paymentSource: "PERSONAL", paymentMethod: "UPI" };
    }
    return null;
  }

  if (norm === "upi" || norm === "gpay" || norm === "phonepe" || norm === "paytm") {
    return { paymentSource: "PERSONAL", paymentMethod: "UPI" };
  }
  if (norm === "cash") {
    return { paymentSource: "PERSONAL", paymentMethod: "CASH" };
  }
  if (norm === "card") {
    return { paymentSource: "PERSONAL", paymentMethod: "CARD" };
  }
  return null;
}

export async function startTransactionDraft(params: {
  env: Env;
  tg: TelegramClient;
  chatId: string | number;
  threadId?: number;
  actorTelegramId: number;
  scope: DraftScope;
  eventId?: number | null;
  trackerId?: number | null;
  scopeLabel: string;
  initialAmountPaise?: number | null;
  isEventGroup?: boolean;
}): Promise<boolean> {
  const {
    env,
    tg,
    chatId,
    threadId,
    actorTelegramId,
    scope,
    eventId,
    trackerId,
    scopeLabel,
    initialAmountPaise,
    isEventGroup,
  } = params;

  const hasInitialAmount = Boolean(initialAmountPaise && initialAmountPaise > 0);
  const step = hasInitialAmount ? "PURPOSE" : "AMOUNT";
  const drafts = new DraftsRepo(env.DB);

  const { draft, supersededMessageId } = await drafts.createOrReplaceDraft({
    chatId: String(chatId),
    threadId: threadId ?? 0,
    actorTelegramId,
    scope,
    eventId: eventId ?? null,
    trackerId: trackerId ?? null,
    step,
    amountPaise: hasInitialAmount ? initialAmountPaise! : null,
  });

  if (supersededMessageId) {
    await tg.safeEditReplyMarkup({
      chat_id: chatId,
      message_id: supersededMessageId,
      reply_markup: { inline_keyboard: [] },
    });
  }

  const initialMarkup =
    step === "AMOUNT" ? txDraftAmountKeyboard(draft.token) : txDraftPurposeKeyboard(draft.token);

  const sent = await tg.sendMessage({
    chat_id: chatId,
    message_thread_id: threadId,
    text: renderTxDraftCard({
      scopeLabel,
      step,
      amountPaise: draft.amount_paise,
      ledgerTag: trackerId ? scopeLabel : null,
      isEventGroup,
    }),
    reply_markup: initialMarkup,
    silent: true,
  });

  if (sent.ok && sent.result?.message_id) {
    await drafts.setDraftMessageId(draft.token, sent.result.message_id);
    return true;
  }

  await drafts.deleteDraft(draft.token, actorTelegramId);
  return false;
}

async function editDraftCard(params: {
  env: Env;
  drafts: DraftsRepo;
  tg: TelegramClient;
  draft: TxDraftRecord;
  isEventGroup: boolean;
  errorHint?: string;
}): Promise<void> {
  const { env, drafts, tg, draft, isEventGroup, errorHint } = params;
  const { scopeLabel, ledgerTag, replyMarkup } = await buildDraftPresentation(env, draft);
  const text = renderTxDraftCard({
    scopeLabel,
    step: draft.step,
    amountPaise: draft.amount_paise,
    purpose: draft.purpose,
    category: draft.category,
    ledgerTag,
    alreadyPaid: Number(draft.already_paid ?? 0) === 1,
    errorHint,
    isEventGroup,
  });

  if (draft.draft_message_id) {
    const edited = await tg.safeEditMessageText({
      chat_id: draft.chat_id,
      message_id: draft.draft_message_id,
      text,
      reply_markup: replyMarkup,
    });
    if (edited.ok) return;
  }

  const sent = await tg.sendMessage({
    chat_id: draft.chat_id,
    message_thread_id: draft.thread_id > 0 ? draft.thread_id : undefined,
    text,
    reply_markup: replyMarkup,
    silent: true,
  });
  if (sent.ok && sent.result?.message_id) {
    draft.draft_message_id = sent.result.message_id;
    await drafts.setDraftMessageId(draft.token, sent.result.message_id).catch(() => undefined);
  }
}

async function commitConsumedDraft(params: {
  draft: TxDraftRecord;
  paymentSource: PaymentSource;
  paymentMethod: PaymentMethod;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  actor: UserRecord;
  actorLabel: string;
  ownerActor: boolean;
  activeMirror: EventMirrorRecord | null;
  fallbackMessageId?: number | null;
}): Promise<{ ok: boolean; toast: string; recoverable?: boolean }> {
  const {
    draft,
    paymentSource,
    paymentMethod,
    env,
    tg,
    ctx,
    ws,
    actor,
    actorLabel,
    ownerActor,
    activeMirror,
    fallbackMessageId,
  } = params;

  const amountPaise = draft.amount_paise ?? 0;
  if (amountPaise <= 0) {
    return { ok: false, toast: "Please enter a valid amount first." };
  }
  const description = (draft.purpose || "General Expense").trim();
  const category: Category =
    draft.category && isValidCategory(draft.category) ? draft.category : inferCategory(description);
  const expenseDate = istDateString(0);
  const cardMessageId = draft.draft_message_id ?? fallbackMessageId ?? null;
  const threadId = draft.thread_id > 0 ? draft.thread_id : undefined;

  const ledger = new LedgerRepo(env.DB);
  const events = new EventsRepo(env.DB);
  const mirrors = new MirrorsRepo(env.DB);

  // 1. Personal (or Personal Tracker) expense commit
  if (draft.scope === "PERSONAL" || !draft.event_id) {
    const effectiveMethod: PaymentMethod = paymentMethod;
    const tracker = draft.tracker_id
      ? await new TrackersRepo(env.DB).getById(draft.tracker_id, true)
      : null;

    const alreadyPaid = Number(draft.already_paid ?? 0) === 1;
    const { txId } = await ledger.recordExpenseAtomic({
      eventId: null,
      trackerId: tracker?.id ?? null,
      paidByParticipantId: null,
      createdByUserId: actor.id,
      paymentSource: "PERSONAL",
      paymentMethod: effectiveMethod,
      amountPaise,
      category,
      description,
      isPersonal: true,
      alreadyPaid,
      expenseDate,
      splitParticipantIds: [],
      sourceChatId: draft.chat_id,
      sourceThreadId: threadId,
    });

    const slipText = renderPersonalExpenseSlip({
      txId,
      amountPaise,
      category,
      description,
      paymentMethod: effectiveMethod,
      expenseDate,
      hasReceipt: false,
      trackerTag: tracker?.tag ?? null,
      alreadyPaid,
    });
    const slipMarkup = personalSlipKeyboard(
      txId,
      effectiveMethod,
      null,
      tracker?.tag ?? null,
      alreadyPaid
    );

    let finalMsgId: number | null = cardMessageId;
    if (cardMessageId) {
      const edited = await tg.safeEditMessageText({
        chat_id: draft.chat_id,
        message_id: cardMessageId,
        text: slipText,
        reply_markup: slipMarkup,
      });
      if (!edited.ok) {
        const sent = await tg.sendMessage({
          chat_id: draft.chat_id,
          message_thread_id: threadId,
          text: slipText,
          reply_markup: slipMarkup,
          silent: true,
        });
        finalMsgId = sent.result?.message_id ?? null;
      }
    } else {
      const sent = await tg.sendMessage({
        chat_id: draft.chat_id,
        message_thread_id: threadId,
        text: slipText,
        reply_markup: slipMarkup,
        silent: true,
      });
      finalMsgId = sent.result?.message_id ?? null;
    }

    const shouldCheckMonthlyBudget = !tracker || tracker.include_in_monthly === 1;
    const scopeAuditLabel = tracker ? tracker.tag : "Personal";

    ctx.waitUntil(
      (async () => {
        if (finalMsgId) {
          await ledger.setTransactionMessages(txId, finalMsgId);
        }
        if (tracker?.thread_id) {
          const savedTx = await ledger.getTransaction(txId);
          if (savedTx) {
            await syncPersonalTxTopicMirror({
              env,
              tg,
              ws,
              tx: savedTx,
              targetTracker: tracker,
              previousMirrorMessageId: null,
            });
          }
        }
        await Promise.all([
          refreshPinnedDashboard(env, tg, ws),
          tracker
            ? refreshTrackerPinnedDashboard(env, tg, ws, tracker.id)
            : Promise.resolve(),
          shouldCheckMonthlyBudget
            ? checkAndAlertCategoryBudget({
                env,
                tg,
                ws,
                ownerUserId: actor.id,
                category,
                expenseDate,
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
            details: `logged ${txId} (${formatINR(amountPaise)}, ${description}, ${scopeAuditLabel} · ${effectiveMethod}${alreadyPaid ? " · Already Paid" : ""})`,
          }),
        ]);
      })()
    );

    return { ok: true, toast: `Saved ${formatINR(amountPaise)}` };
  }

  // 2. Event expense commit (#Event topic or Linked Event Group)
  const event = await events.getById(draft.event_id);
  if (!event) {
    return { ok: false, toast: "Event is no longer active.", recoverable: false };
  }

  const inEventGroup = Boolean(activeMirror && activeMirror.event_id === event.id);
  if (inEventGroup && !ownerActor && activeMirror!.is_paused === 1) {
    return {
      ok: false,
      toast: "Mirror sync is currently paused by the Event Manager.",
      recoverable: true,
    };
  }
  if (inEventGroup && !ownerActor && activeMirror!.mode !== "COLLAB") {
    return { ok: false, toast: "Event Manager Only mode is active.", recoverable: true };
  }

  const actorParticipant = ownerActor
    ? await events.ensureUserParticipant(event.id, actor)
    : await events.ensurePendingUserParticipant(event.id, actor);

  const allMembers = await events.listActiveParticipants(event.id);
  const splitIds = allMembers.map((m) => m.id);
  if (!splitIds.includes(actorParticipant.id)) splitIds.push(actorParticipant.id);

  const effectiveSource: PaymentSource = paymentSource;
  const effectiveMethod: PaymentMethod =
    effectiveSource === "KITTY" && paymentMethod === "CARD" ? "UPI" : paymentMethod;
  const approvalStatus = ownerActor ? "APPROVED" : "PENDING";

  const { txId, splits } = await ledger.recordExpenseAtomic({
    eventId: event.id,
    paidByParticipantId: actorParticipant.id,
    createdByUserId: actor.id,
    paymentSource: effectiveSource,
    paymentMethod: effectiveMethod,
    amountPaise,
    category,
    description,
    isPersonal: false,
    splitMode: "ALL",
    expenseDate,
    approvalStatus,
    splitParticipantIds: splitIds,
    sourceChatId: ws.supergroup_id || draft.chat_id,
    sourceThreadId: event.thread_id,
  });

  const splitAmounts = splits.map((s) => s.amountPaise);

  // 2A. Non-owner Collab Member submission in Event Group
  if (!ownerActor) {
    const ackText = renderCollabPendingAck({
      txId,
      amountPaise,
      description,
      submitterLabel: actorParticipant.display_name,
    });
    const ackMarkup = tripSlipMirrorKeyboard({
      txId,
      hasReceipt: false,
      pendingApproval: true,
    });

    let mirrorMsgId: number | null = cardMessageId;
    if (cardMessageId) {
      const edited = await tg.safeEditMessageText({
        chat_id: draft.chat_id,
        message_id: cardMessageId,
        text: ackText,
        reply_markup: ackMarkup,
      });
      if (!edited.ok) {
        const sent = await tg.sendMessage({
          chat_id: draft.chat_id,
          text: ackText,
          reply_markup: ackMarkup,
          silent: true,
        });
        mirrorMsgId = sent.result?.message_id ?? null;
      }
    } else {
      const sent = await tg.sendMessage({
        chat_id: draft.chat_id,
        text: ackText,
        reply_markup: ackMarkup,
        silent: true,
      });
      mirrorMsgId = sent.result?.message_id ?? null;
    }

    let verifyMsgId: number | null = null;
    if (ws.supergroup_id) {
      const verifySent = await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: event.thread_id,
        text: renderTripExpenseSlip({
          txId,
          amountPaise,
          category,
          description,
          payerLabel: actorParticipant.display_name,
          eventTag: event.tag,
          paymentSource: effectiveSource,
          paymentMethod: effectiveMethod,
          splitAmountsPaise: splitAmounts,
          hasReceipt: false,
          pendingSubmitter: actorParticipant.display_name,
        }),
        reply_markup: tripSlipOwnerKeyboard({
          txId,
          payerLabel: actorParticipant.display_name,
          paymentSource: effectiveSource,
          paymentMethod: effectiveMethod,
          pendingApproval: true,
        }),
        silent: false, // Sounded verification card for Event Manager
      });
      verifyMsgId = verifySent.result?.message_id ?? null;
    }

    ctx.waitUntil(ledger.setTransactionMessages(txId, verifyMsgId, mirrorMsgId));
    return { ok: true, toast: "Submitted for verification" };
  }

  // 2B. Owner Event Expense (logged inside either #Event Topic OR Linked Event Group)
  const ownerSlipText = renderTripExpenseSlip({
    txId,
    amountPaise,
    category,
    description,
    payerLabel: actorParticipant.display_name,
    eventTag: event.tag,
    paymentSource: effectiveSource,
    paymentMethod: effectiveMethod,
    splitAmountsPaise: splitAmounts,
    hasReceipt: false,
  });
  const ownerSlipMarkup = tripSlipOwnerKeyboard({
    txId,
    payerLabel: actorParticipant.display_name,
    paymentSource: effectiveSource,
    paymentMethod: effectiveMethod,
  });

  const mirrorSlipText = renderTripExpenseSlip({
    txId,
    amountPaise,
    category,
    description,
    payerLabel: actorParticipant.display_name,
    eventTag: event.tag,
    paymentSource: effectiveSource,
    paymentMethod: effectiveMethod,
    splitAmountsPaise: splitAmounts,
    hasReceipt: false,
    forEventGroup: true,
  });
  const mirror = inEventGroup ? activeMirror : await mirrors.getByEventId(event.id);
  const canRequestEdit = Boolean(mirror && mirror.mode === "COLLAB" && mirror.is_paused !== 1);
  const mirrorSlipMarkup = tripSlipMirrorKeyboard({
    txId,
    hasReceipt: false,
    paymentSource: effectiveSource,
    paymentMethod: effectiveMethod,
    canRequestEdit,
  });

  if (inEventGroup) {
    // Owner used guided wizard directly inside Linked Event Group -> edit group draft card in place + mirror to private #Event topic
    let mirrorMsgId: number | null = cardMessageId;
    if (cardMessageId) {
      const edited = await tg.safeEditMessageText({
        chat_id: draft.chat_id,
        message_id: cardMessageId,
        text: mirrorSlipText,
        reply_markup: mirrorSlipMarkup,
      });
      if (!edited.ok) {
        const sent = await tg.sendMessage({
          chat_id: draft.chat_id,
          text: mirrorSlipText,
          reply_markup: mirrorSlipMarkup,
          silent: true,
        });
        mirrorMsgId = sent.result?.message_id ?? null;
      }
    } else {
      const sent = await tg.sendMessage({
        chat_id: draft.chat_id,
        text: mirrorSlipText,
        reply_markup: mirrorSlipMarkup,
        silent: true,
      });
      mirrorMsgId = sent.result?.message_id ?? null;
    }

    ctx.waitUntil(
      (async () => {
        let sourceMsgId: number | null = null;
        if (ws.supergroup_id) {
          const privSent = await tg.sendMessage({
            chat_id: ws.supergroup_id,
            message_thread_id: event.thread_id,
            text: ownerSlipText,
            reply_markup: ownerSlipMarkup,
            silent: true,
          });
          sourceMsgId = privSent.result?.message_id ?? null;
        }
        await ledger.setTransactionMessages(txId, sourceMsgId, mirrorMsgId);
        const tasks: Promise<unknown>[] = [
          refreshPinnedDashboard(env, tg, ws),
          refreshEventPinnedDashboards(env, tg, ws, event.id),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "TX_CREATE",
            actorUserId: actor.id,
            actorLabel,
            refType: "TX",
            refId: txId,
            details: `logged ${txId} (${formatINR(amountPaise)}, ${description}, ${event.tag}) via Event Group`,
          }),
        ];
        if (effectiveSource === "KITTY") {
          tasks.push(
            checkAndPromptExpenseShortfall({
              env,
              tg,
              ws,
              event,
              txId,
              txAmountPaise: amountPaise,
              method: effectiveMethod === "CASH" ? "CASH" : "UPI",
            })
          );
        }
        await Promise.all(tasks);
      })()
    );

    return { ok: true, toast: `Saved ${formatINR(amountPaise)}` };
  }

  // Owner used guided wizard in Vault #Event topic -> edit topic draft card in place + mirror to Event Group
  let sourceMsgId: number | null = cardMessageId;
  if (cardMessageId) {
    const edited = await tg.safeEditMessageText({
      chat_id: draft.chat_id,
      message_id: cardMessageId,
      text: ownerSlipText,
      reply_markup: ownerSlipMarkup,
    });
    if (!edited.ok) {
      const sent = await tg.sendMessage({
        chat_id: ws.supergroup_id || draft.chat_id,
        message_thread_id: event.thread_id,
        text: ownerSlipText,
        reply_markup: ownerSlipMarkup,
        silent: true,
      });
      sourceMsgId = sent.result?.message_id ?? null;
    }
  } else {
    const sent = await tg.sendMessage({
      chat_id: ws.supergroup_id || draft.chat_id,
      message_thread_id: event.thread_id,
      text: ownerSlipText,
      reply_markup: ownerSlipMarkup,
      silent: true,
    });
    sourceMsgId = sent.result?.message_id ?? null;
  }

  ctx.waitUntil(
    (async () => {
      let mirrorMsgId: number | null = null;
      if (mirror) {
        const mSent = await sendToEventGroupWithRecovery({
          env,
          tg,
          ws,
          mirror,
          text: mirrorSlipText,
          replyMarkup: mirrorSlipMarkup,
          silent: true,
        });
        mirrorMsgId = mSent.result?.message_id ?? null;
      }
      await ledger.setTransactionMessages(txId, sourceMsgId, mirrorMsgId);

      const tasks: Promise<unknown>[] = [
        refreshPinnedDashboard(env, tg, ws),
        refreshEventPinnedDashboards(env, tg, ws, event.id),
        checkAndAlertCategoryBudget({
          env,
          tg,
          ws,
          ownerUserId: actor.id,
          category,
          expenseDate,
        }),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "TX_CREATE",
          actorUserId: actor.id,
          actorLabel,
          refType: "TX",
          refId: txId,
          details: `logged ${txId} (${formatINR(amountPaise)}, ${description}, ${event.tag})`,
        }),
      ];

      if (effectiveSource === "KITTY") {
        tasks.push(
          checkAndPromptExpenseShortfall({
            env,
            tg,
            ws,
            event,
            txId,
            txAmountPaise: amountPaise,
            method: effectiveMethod === "CASH" ? "CASH" : "UPI",
          })
        );
      }
      await Promise.all(tasks);
    })()
  );

  return { ok: true, toast: `Saved ${formatINR(amountPaise)}` };
}

// Handles user text replies while an interactive draft is active in the same chat/topic
export async function handleDraftTextReply(params: {
  msg: TelegramMessage;
  draft: TxDraftRecord;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  activeMirror: EventMirrorRecord | null;
}): Promise<Response> {
  const { msg, draft, env, tg, ctx, ws, activeMirror } = params;
  if (!msg.from || !msg.text) return new Response("OK");

  const text = msg.text.trim();
  const drafts = new DraftsRepo(env.DB);
  const isEventGroup = Boolean(activeMirror);

  // Step 1: Amount
  if (draft.step === "AMOUNT") {
    const cleanedAmt = text.replace(/^(?:₹|rs\.?|inr)\s*/i, "").replace(/\s*(?:₹|rs\.?|inr|\/-)$/i, "");
    const paise = parseRupeesToPaise(cleanedAmt);
    if (paise <= 0 || /^\d{10,}$/.test(cleanedAmt)) {
      await editDraftCard({
        env,
        drafts,
        tg,
        draft,
        isEventGroup,
        errorHint: "Please enter a valid amount (e.g. 450, 1.5k, or 1200).",
      });
      return new Response("OK");
    }

    const updated = await drafts.updateDraft(draft.token, msg.from.id, {
      step: "PURPOSE",
      amountPaise: paise,
    });
    if (updated) {
      await editDraftCard({ env, drafts, tg, draft: updated, isEventGroup });
    }
    return new Response("OK");
  }

  // Step 2: Purpose
  if (draft.step === "PURPOSE") {
    const purpose = text.replace(/\s+/g, " ").slice(0, 120);
    if (!purpose) {
      await editDraftCard({
        env,
        drafts,
        tg,
        draft,
        isEventGroup,
        errorHint: "Type a short purpose (e.g. Petrol, Dinner) or tap a category below.",
      });
      return new Response("OK");
    }

    const category = inferCategory(purpose);
    const updated = await drafts.updateDraft(draft.token, msg.from.id, {
      step: "METHOD",
      purpose,
      category,
    });
    if (updated) {
      await editDraftCard({ env, drafts, tg, draft: updated, isEventGroup });
    }
    return new Response("OK");
  }

  // Step 3: Payment Method (allow typing "upi", "cash", "card", "pool", "skip" or gently nudge button tap)
  const parsedMethod = parseMethodFromText(text, draft.scope);
  if (parsedMethod) {
    if (!draft.amount_paise || draft.amount_paise <= 0) {
      const reset = await drafts.updateDraft(draft.token, msg.from.id, { step: "AMOUNT" });
      if (reset) {
        await editDraftCard({
          env,
          drafts,
          tg,
          draft: reset,
          isEventGroup,
          errorHint: "Please enter a valid amount first (e.g. 450).",
        });
      }
      return new Response("OK");
    }

    const consumed = await drafts.consumeDraft(draft.token, msg.from.id);
    if (!consumed) return new Response("OK");

    const users = new UsersRepo(env.DB);
    const actor = await users.syncUser(msg.from);
    const actorLabel = displayHandle(actor.username, actor.first_name);
    const ownerActor = isOwner(env, msg.from.id);

    try {
      const res = await commitConsumedDraft({
        draft: consumed,
        paymentSource: parsedMethod.paymentSource,
        paymentMethod: parsedMethod.paymentMethod,
        env,
        tg,
        ctx,
        ws,
        actor,
        actorLabel,
        ownerActor,
        activeMirror,
      });
      if (!res.ok) {
        if (res.recoverable) {
          await drafts.restoreDraft(consumed).catch(() => undefined);
          await editDraftCard({
            env,
            drafts,
            tg,
            draft: consumed,
            isEventGroup,
            errorHint: res.toast,
          });
        } else if (consumed.draft_message_id) {
          await tg
            .deleteOrRedact(
              consumed.chat_id,
              consumed.draft_message_id,
              `<i>${escapeHTML(res.toast)}</i>`
            )
            .catch(() => undefined);
        }
      }
    } catch (err) {
      console.error("Draft text commit failed, restoring draft:", err);
      await drafts.restoreDraft(consumed).catch((restoreErr) => {
        console.error("Failed to restore draft after text commit error:", restoreErr);
      });
      const reason = summarizeCommitError(err);
      if (ownerActor) {
        ctx.waitUntil(
          logAuditEvent({
            env,
            tg,
            ws,
            action: "TX_SAVE_ERR",
            actorUserId: actor.id,
            actorLabel,
            refType: "TX",
            refId: consumed.token,
            details: `save failed (${reason})`,
          }).catch(() => {})
        );
      }
      await editDraftCard({
        env,
        drafts,
        tg,
        draft: consumed,
        isEventGroup,
        errorHint: ownerActor
          ? `Could not save right now (${reason}) — please tap a payment method to try again.`
          : "Could not save right now — please tap a payment method to try again.",
      });
    }
    return new Response("OK");
  }

  await editDraftCard({
    env,
    drafts,
    tg,
    draft,
    isEventGroup,
    errorHint: "Tap a payment method below, or type UPI, Cash, or Skip to save.",
  });
  return new Response("OK");
}

// Handles inline buttons for the 3-step guided wizard
export async function handleDraftCallbacks(params: {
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
  const { cq, data, env, tg, ctx, ws, actor, actorLabel, ownerActor, activeMirror } = params;
  const msg = cq.message;

  const isDraftCallback =
    data.startsWith(CB.REC_START) ||
    data.startsWith(CB.DFT_CAT) ||
    data.startsWith(CB.DFT_TRK_OPEN) ||
    data.startsWith(CB.DFT_TRK_SET) ||
    data.startsWith(CB.DFT_TRK_BACK) ||
    data.startsWith(CB.DFT_PAID_TOGGLE) ||
    data.startsWith(CB.DFT_SAVE) ||
    data.startsWith(CB.DFT_BACK) ||
    data.startsWith(CB.DFT_CANCEL);

  if (!isDraftCallback) return false;
  if (!msg) {
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  const drafts = new DraftsRepo(env.DB);

  // 1. "+ Record Expense" entry point from Dashboard / Start / Event Status
  if (data.startsWith(CB.REC_START)) {
    const spec = data.slice(CB.REC_START.length);

    if (spec === "P") {
      if (!ownerActor || activeMirror) {
        await tg.answerCallbackQuery(cq.id, "Personal expenses are Owner-only.", true);
        return true;
      }
      // If tapped inside #Dashboard topic, send the live draft into #Personal topic if linked,
      // or directly in DM when invoked from private chat.
      const inDm = msg.chat.type === "private";
      const targetChatId = inDm ? String(msg.chat.id) : (ws.supergroup_id || String(msg.chat.id));
      const targetThreadId = inDm
        ? undefined
        : msg.message_thread_id === ws.topic_dashboard && ws.topic_personal
          ? ws.topic_personal
          : msg.message_thread_id;

      await startTransactionDraft({
        env,
        tg,
        chatId: targetChatId,
        threadId: targetThreadId,
        actorTelegramId: cq.from.id,
        scope: "PERSONAL",
        eventId: null,
        scopeLabel: "Personal",
        isEventGroup: false,
      });

      const routedToPersonal =
        !inDm && msg.message_thread_id === ws.topic_dashboard && Boolean(ws.topic_personal);
      await tg.answerCallbackQuery(
        cq.id,
        routedToPersonal ? "Draft opened in Personal topic" : "Enter the amount"
      );
      return true;
    }

    if (spec.startsWith("E:")) {
      const eventId = Number.parseInt(spec.slice(2), 10);
      if (!Number.isInteger(eventId)) {
        await tg.answerCallbackQuery(cq.id, "Invalid event.", true);
        return true;
      }
      if (activeMirror) {
        if (activeMirror.event_id !== eventId) {
          await tg.answerCallbackQuery(cq.id, "Unavailable in this group.", true);
          return true;
        }
        if (!ownerActor && activeMirror.is_paused === 1) {
          await tg.answerCallbackQuery(
            cq.id,
            "Mirror sync is currently paused by the Event Manager.",
            true
          );
          return true;
        }
        if (!ownerActor && activeMirror.mode !== "COLLAB") {
          await tg.answerCallbackQuery(
            cq.id,
            "Event Manager Only mode is active. Only the Event Manager can record expenses.",
            true
          );
          return true;
        }
      } else if (!ownerActor) {
        await tg.answerCallbackQuery(cq.id, "Owner only.", true);
        return true;
      }

      const evt = await new EventsRepo(env.DB).getById(eventId);
      if (!evt) {
        await tg.answerCallbackQuery(cq.id, "Event is archived or unavailable.", true);
        return true;
      }

      const targetChatId = activeMirror ? String(msg.chat.id) : (ws.supergroup_id || String(msg.chat.id));
      const targetThreadId = activeMirror ? msg.message_thread_id : evt.thread_id;

      await startTransactionDraft({
        env,
        tg,
        chatId: targetChatId,
        threadId: targetThreadId,
        actorTelegramId: cq.from.id,
        scope: "EVENT",
        eventId: evt.id,
        scopeLabel: evt.tag,
        isEventGroup: Boolean(activeMirror),
      });
      await tg.answerCallbackQuery(cq.id, "Enter the amount");
      return true;
    }

    if (spec.startsWith("T:")) {
      if (!ownerActor || activeMirror) {
        await tg.answerCallbackQuery(cq.id, "Long-Term Ledgers are Owner-only.", true);
        return true;
      }
      const trackerId = Number.parseInt(spec.slice(2), 10);
      const tracker = Number.isInteger(trackerId)
        ? await new TrackersRepo(env.DB).getById(trackerId)
        : null;
      if (!tracker) {
        await tg.answerCallbackQuery(cq.id, "Ledger is archived or unavailable.", true);
        return true;
      }

      const inDm = msg.chat.type === "private";
      const targetChatId = inDm ? String(msg.chat.id) : (ws.supergroup_id || String(msg.chat.id));
      const targetThreadId = inDm ? undefined : (tracker.thread_id ?? msg.message_thread_id);

      await startTransactionDraft({
        env,
        tg,
        chatId: targetChatId,
        threadId: targetThreadId,
        actorTelegramId: cq.from.id,
        scope: "PERSONAL",
        eventId: null,
        trackerId: tracker.id,
        scopeLabel: tracker.tag,
        isEventGroup: false,
      });
      await tg.answerCallbackQuery(cq.id, "Enter the amount");
      return true;
    }

    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 2. Step 2 Quick Category Chip Tap -> advances to Step 3 (Payment Method)
  if (data.startsWith(CB.DFT_CAT)) {
    const rest = data.slice(CB.DFT_CAT.length);
    const sep = rest.indexOf(":");
    const token = sep >= 0 ? rest.slice(0, sep) : "";
    const cat = sep >= 0 ? rest.slice(sep + 1) : "";
    if (!token || !isValidCategory(cat)) {
      await tg.answerCallbackQuery(cq.id, "Invalid category.", true);
      return true;
    }

    const existing = await drafts.getByToken(token);
    if (!existing) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Draft expired. Tap + Record Expense to start again.", true);
      return true;
    }
    if (existing.actor_telegram_id !== cq.from.id) {
      await tg.answerCallbackQuery(cq.id, "This draft belongs to another member.", true);
      return true;
    }

    const updated = await drafts.updateDraft(token, cq.from.id, {
      step: "METHOD",
      purpose: cat,
      category: cat,
    });
    if (updated) {
      await editDraftCard({
        env,
        drafts,
        tg,
        draft: updated,
        isEventGroup: Boolean(activeMirror),
      });
    }
    await tg.answerCallbackQuery(cq.id, `Purpose: ${cat}`);
    return true;
  }

  // 2B. Step 3 Ledger Destination Picker Open (Personal drafts only)
  if (data.startsWith(CB.DFT_TRK_OPEN)) {
    const token = data.slice(CB.DFT_TRK_OPEN.length);
    const existing = await drafts.getByToken(token);
    if (!existing) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Draft expired.", true);
      return true;
    }
    if (existing.actor_telegram_id !== cq.from.id || !ownerActor || existing.scope !== "PERSONAL") {
      await tg.answerCallbackQuery(cq.id, "Long-Term Ledgers are Owner-only.", true);
      return true;
    }
    const activeTrackers = await new TrackersRepo(env.DB).listActive();
    if (activeTrackers.length === 0 && !existing.tracker_id) {
      await tg.answerCallbackQuery(cq.id, "No active ledgers yet. Create one in /ledger.", true);
      return true;
    }
    await tg.safeEditReplyMarkup({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      reply_markup: txDraftLedgerPickerKeyboard(token, activeTrackers, existing.tracker_id),
    });
    await tg.answerCallbackQuery(cq.id, "Choose a ledger");
    return true;
  }

  // 2C. Step 3 Ledger Picker Back
  if (data.startsWith(CB.DFT_TRK_BACK)) {
    const token = data.slice(CB.DFT_TRK_BACK.length);
    const existing = await drafts.getByToken(token);
    if (!existing) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Draft expired.", true);
      return true;
    }
    if (existing.actor_telegram_id !== cq.from.id) {
      await tg.answerCallbackQuery(cq.id, "This draft belongs to another member.", true);
      return true;
    }
    await editDraftCard({
      env,
      drafts,
      tg,
      draft: existing,
      isEventGroup: Boolean(activeMirror),
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 2D. Step 3 Ledger Picker Select
  if (data.startsWith(CB.DFT_TRK_SET)) {
    const rest = data.slice(CB.DFT_TRK_SET.length);
    const sep = rest.indexOf(":");
    const token = sep >= 0 ? rest.slice(0, sep) : "";
    const targetId = sep >= 0 ? Number.parseInt(rest.slice(sep + 1), 10) : Number.NaN;

    const existing = token ? await drafts.getByToken(token) : null;
    if (!existing) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Draft expired.", true);
      return true;
    }
    if (existing.actor_telegram_id !== cq.from.id || !ownerActor || existing.scope !== "PERSONAL") {
      await tg.answerCallbackQuery(cq.id, "Long-Term Ledgers are Owner-only.", true);
      return true;
    }
    if (!Number.isInteger(targetId) || targetId < 0) {
      await tg.answerCallbackQuery(cq.id, "Invalid ledger.", true);
      return true;
    }

    const targetTracker = targetId > 0 ? await new TrackersRepo(env.DB).getById(targetId) : null;
    if (targetId > 0 && !targetTracker) {
      await tg.answerCallbackQuery(cq.id, "That ledger is archived or unavailable.", true);
      return true;
    }

    const updated = await drafts.updateTrackerId(
      token,
      cq.from.id,
      targetTracker ? targetTracker.id : null
    );
    if (updated) {
      await editDraftCard({
        env,
        drafts,
        tg,
        draft: updated,
        isEventGroup: Boolean(activeMirror),
      });
    }
    await tg.answerCallbackQuery(
      cq.id,
      targetTracker ? `Ledger: ${targetTracker.tag}` : "Ledger: Personal"
    );
    return true;
  }

  // 2E. Step 3 Toggle Already Paid (Balance: Deduct Now <-> Already Paid)
  if (data.startsWith(CB.DFT_PAID_TOGGLE)) {
    const token = data.slice(CB.DFT_PAID_TOGGLE.length);
    const existing = await drafts.getByToken(token);
    if (!existing) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Draft expired.", true);
      return true;
    }
    if (existing.actor_telegram_id !== cq.from.id || !ownerActor || existing.scope !== "PERSONAL") {
      await tg.answerCallbackQuery(cq.id, "Unavailable on this draft.", true);
      return true;
    }
    const updated = await drafts.toggleAlreadyPaid(token, cq.from.id);
    if (updated) {
      await editDraftCard({
        env,
        drafts,
        tg,
        draft: updated,
        isEventGroup: Boolean(activeMirror),
      });
      const isPaid = Number(updated.already_paid ?? 0) === 1;
      await tg.answerCallbackQuery(
        cq.id,
        isPaid ? "Already Paid: ON (skips balance)" : "Already Paid: OFF (deducts balance)"
      );
      return true;
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 3. Back Button (METHOD -> PURPOSE -> AMOUNT)
  if (data.startsWith(CB.DFT_BACK)) {
    const token = data.slice(CB.DFT_BACK.length);
    const existing = await drafts.getByToken(token);
    if (!existing) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Draft expired.", true);
      return true;
    }
    if (existing.actor_telegram_id !== cq.from.id) {
      await tg.answerCallbackQuery(cq.id, "This draft belongs to another member.", true);
      return true;
    }

    const prevStep = existing.step === "METHOD" ? "PURPOSE" : "AMOUNT";
    const updated = await drafts.updateDraft(token, cq.from.id, {
      step: prevStep,
      ...(prevStep === "AMOUNT" ? { amountPaise: null, purpose: null, category: null } : {}),
    });
    if (updated) {
      await editDraftCard({
        env,
        drafts,
        tg,
        draft: updated,
        isEventGroup: Boolean(activeMirror),
      });
    }
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // 4. Cancel Draft
  if (data.startsWith(CB.DFT_CANCEL)) {
    const token = data.slice(CB.DFT_CANCEL.length);
    const existing = await drafts.getByToken(token);
    if (existing && existing.actor_telegram_id !== cq.from.id && !ownerActor) {
      await tg.answerCallbackQuery(cq.id, "This draft belongs to another member.", true);
      return true;
    }
    await drafts.deleteDraft(token);
    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Entry cancelled.</i>`);
    await tg.answerCallbackQuery(cq.id, "Cancelled");
    return true;
  }

  // 5. Final Step 3 Save / Skip -> atomic consume & commit
  if (data.startsWith(CB.DFT_SAVE)) {
    const rest = data.slice(CB.DFT_SAVE.length);
    const sep = rest.indexOf(":");
    const token = sep >= 0 ? rest.slice(0, sep) : "";
    const code = sep >= 0 ? rest.slice(sep + 1) : "PU";

    const existing = await drafts.getByToken(token);
    if (!existing) {
      await tg.safeEditReplyMarkup({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        reply_markup: { inline_keyboard: [] },
      });
      await tg.answerCallbackQuery(cq.id, "Draft expired or already saved.", true);
      return true;
    }
    if (existing.actor_telegram_id !== cq.from.id) {
      await tg.answerCallbackQuery(cq.id, "This draft belongs to another member.", true);
      return true;
    }

    const methodSpec = parseMethodCode(code, existing.scope);
    if (!methodSpec) {
      await tg.answerCallbackQuery(cq.id, "Invalid payment method.", true);
      return true;
    }

    if (!existing.amount_paise || existing.amount_paise <= 0) {
      await tg.answerCallbackQuery(cq.id, "Please enter a valid amount first.", true);
      return true;
    }

    const consumed = await drafts.consumeDraft(token, cq.from.id);
    if (!consumed) {
      await tg.answerCallbackQuery(cq.id, "Already saved.", true);
      return true;
    }

    try {
      const res = await commitConsumedDraft({
        draft: consumed,
        paymentSource: methodSpec.paymentSource,
        paymentMethod: methodSpec.paymentMethod,
        env,
        tg,
        ctx,
        ws,
        actor,
        actorLabel,
        ownerActor,
        activeMirror,
        fallbackMessageId: msg.message_id,
      });
      if (!res.ok) {
        if (res.recoverable) {
          await drafts.restoreDraft(consumed).catch(() => undefined);
        } else {
          await tg
            .deleteOrRedact(msg.chat.id, msg.message_id, `<i>${escapeHTML(res.toast)}</i>`)
            .catch(() => undefined);
        }
      }
      await tg.answerCallbackQuery(cq.id, res.toast, !res.ok);
    } catch (err) {
      console.error("Draft callback commit failed, restoring draft:", err);
      await drafts.restoreDraft(consumed).catch((restoreErr) => {
        console.error("Failed to restore draft after callback commit error:", restoreErr);
      });
      if (ownerActor) {
        const reason = summarizeCommitError(err);
        ctx.waitUntil(
          logAuditEvent({
            env,
            tg,
            ws,
            action: "TX_SAVE_ERR",
            actorUserId: actor.id,
            actorLabel,
            refType: "TX",
            refId: consumed.token,
            details: `save failed (${reason})`,
          }).catch(() => {})
        );
      }
      await tg.answerCallbackQuery(cq.id, formatSaveFailureAlert(err, ownerActor), true);
    }
    return true;
  }

  return false;
}
