import { CB } from "../../config/constants";
import { ActionsRepo } from "../../db/actions";
import { EventsRepo } from "../../db/events";
import { LedgerRepo } from "../../db/ledger";
import { MirrorsRepo } from "../../db/mirrors";
import { RemindersRepo } from "../../db/reminders";
import { SettlementsRepo } from "../../db/settlements";
import { buildTripCsv } from "../../domain/csv";
import { computeMinCashFlow } from "../../domain/mincashflow";
import { formatINR } from "../../domain/money";
import { buildShareableTripReport } from "../../domain/report";
import { logAuditEvent } from "../../services/audit";
import { refreshEventPinnedDashboards, refreshPinnedDashboard } from "../../services/dashboard";
import { sendToEventGroupWithRecovery } from "../../services/mirror";
import { TelegramClient } from "../../services/telegram";
import { Env } from "../../types/env";
import { EventMirrorRecord, KittyMethod, UserRecord, WorkspaceConfig } from "../../types/domain";
import { TelegramCallbackQuery } from "../../types/telegram";
import {
  renderCsvExportCaption,
  renderDepositCard,
  renderIndividualSettlementCard,
  renderMembersPanelCard,
  renderPoolStatusCard,
  renderSettlementOverviewCard,
  renderSettlementsListCard,
  renderSplitDetailClearedCard,
  renderSplitReminderCard,
  renderTripExpenseSlip,
} from "../../ui/cards";
import { escapeHTML } from "../../ui/html";
import {
  depositOwnerKeyboard,
  individualSettlementKeyboard,
  membersPanelKeyboard,
  poolStatusKeyboard,
  settlementOverviewKeyboard,
  settlementsPickerKeyboard,
  shortfallMemberPickerKeyboard,
  splitDetailClearedKeyboard,
  splitReminderKeyboard,
  tripReportKeyboard,
  tripSlipMirrorKeyboard,
  tripSlipOwnerKeyboard,
} from "../../ui/keyboards";
import { renderAndSyncTxCard } from "./tx";

export async function handleEventCallbacks(params: {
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
  if (!msg) return false;

  const events = new EventsRepo(env.DB);
  const ledger = new LedgerRepo(env.DB);
  const settlements = new SettlementsRepo(env.DB);
  const reminders = new RemindersRepo(env.DB);
  const actions = new ActionsRepo(env.DB);
  const mirrors = new MirrorsRepo(env.DB);

  const isOwnerContext = ownerActor && !activeMirror;
  const inRemindersTopic = ws.topic_reminders !== null && msg.message_thread_id === ws.topic_reminders;

  async function editToSettlementOverview(eventId: number, toastOnUnchanged?: string) {
    const event = await events.getById(eventId);
    if (!event) {
      await tg.answerCallbackQuery(cq.id, "Event is archived or unavailable.", true);
      return;
    }
    const { members, totalSpendPaise, ledgerVersion } = await ledger.calculateEventNetBalances(event.id);
    const { transfers, parityDeltaPaise, parityAllowed } = computeMinCashFlow(members);
    const openRows = await settlements.syncOpenTransfers(event.id, event.tag, transfers, ledgerVersion);

    const res = await tg.safeEditMessageText({
      chat_id: msg!.chat.id,
      message_id: msg!.message_id,
      text: renderSettlementOverviewCard({
        eventTag: event.tag,
        totalSpendPaise,
        memberLabels: members.map((m) => m.label),
        transfers: openRows,
        parityDeltaPaise,
        parityAllowed,
      }),
      reply_markup: settlementOverviewKeyboard(event.id, openRows.length > 0, isOwnerContext),
    });
    await tg.answerCallbackQuery(cq.id, res.unchanged ? toastOnUnchanged || "Already up to date" : undefined);
  }

  async function editToSettlementsPicker(eventId: number, requestedPage = 1, toastOnUnchanged?: string) {
    const event = await events.getById(eventId);
    if (!event) {
      await tg.answerCallbackQuery(cq.id, "Event is archived or unavailable.", true);
      return;
    }
    const { members, ledgerVersion } = await ledger.calculateEventNetBalances(event.id);
    const { transfers } = computeMinCashFlow(members);
    const openRows = await settlements.syncOpenTransfers(event.id, event.tag, transfers, ledgerVersion);
    const { markup, page, totalPages } = settlementsPickerKeyboard({
      eventId: event.id,
      transfers: openRows,
      page: requestedPage,
    });

    const res = await tg.safeEditMessageText({
      chat_id: msg!.chat.id,
      message_id: msg!.message_id,
      text: renderSettlementsListCard({
        eventTag: event.tag,
        totalCount: openRows.length,
        page,
        totalPages,
      }),
      reply_markup: markup,
    });
    await tg.answerCallbackQuery(cq.id, res.unchanged ? toastOnUnchanged : undefined);
  }

  // Level 1: Event Status / Pool
  if (data.startsWith(CB.NAV_POOL) || data.startsWith(CB.REF_POOL)) {
    const eventId = Number.parseInt(data.split(":")[2], 10);
    if (!Number.isInteger(eventId) || (activeMirror && activeMirror.event_id !== eventId)) {
      await tg.answerCallbackQuery(cq.id, "Unavailable.", true);
      return true;
    }
    const summary = await ledger.getPoolSummary(eventId);
    if (!summary) {
      await tg.answerCallbackQuery(cq.id, "Event unavailable.", true);
      return true;
    }
    const res = await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderPoolStatusCard(summary),
      reply_markup: poolStatusKeyboard(eventId, isOwnerContext),
    });
    await tg.answerCallbackQuery(cq.id, res.unchanged ? "Already up to date" : undefined);
    return true;
  }

  // Level 1b: Event Members drill-down from Event Status (Owner Only, with ← Event Status back button)
  if (data.startsWith(CB.NAV_MEMBERS)) {
    if (!isOwnerContext) {
      await tg.answerCallbackQuery(cq.id, "Only the Event Manager can manage members.", true);
      return true;
    }
    const eventId = Number.parseInt(data.slice(CB.NAV_MEMBERS.length), 10);
    const evt = Number.isInteger(eventId) ? await events.getById(eventId) : null;
    if (!evt) {
      await tg.answerCallbackQuery(cq.id, "Event unavailable.", true);
      return true;
    }
    const [all, unmapped] = await Promise.all([
      events.listActiveParticipants(evt.id),
      events.listUnmappedGroupMembers(evt.id),
    ]);
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderMembersPanelCard({
        eventTag: evt.tag,
        members: all,
        eventManagerParticipantId: evt.custodian_participant_id,
        unmappedMembers: unmapped,
      }),
      reply_markup: membersPanelKeyboard(evt.id, true),
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Level 2: Settlement Overview
  if (data.startsWith(CB.NAV_SETTLE) || data.startsWith(CB.REF_SETTLE)) {
    const eventId = Number.parseInt(data.split(":")[2], 10);
    if (!Number.isInteger(eventId) || (activeMirror && activeMirror.event_id !== eventId)) {
      await tg.answerCallbackQuery(cq.id, "Unavailable.", true);
      return true;
    }
    await editToSettlementOverview(eventId, "Already up to date");
    return true;
  }

  // Non-responsive Page Number Indicator Button
  if (data === CB.SET_PAGE_NOOP) {
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Paginated Pending Settlements Picker (Owner Only)
  if (data.startsWith(CB.SET_LIST)) {
    if (!isOwnerContext) {
      await tg.answerCallbackQuery(cq.id, "Only the Event Manager can manage settlements.", true);
      return true;
    }
    const [eventIdStr, pageStr] = data.slice(CB.SET_LIST.length).split(":");
    const eventId = Number.parseInt(eventIdStr, 10);
    const page = Math.max(1, Number.parseInt(pageStr || "1", 10) || 1);
    if (!Number.isInteger(eventId)) {
      await tg.answerCallbackQuery(cq.id, "Unavailable.", true);
      return true;
    }
    await editToSettlementsPicker(eventId, page);
    return true;
  }

  // Open Individual Settlement Card In Place from Picker (Owner Only)
  if (data.startsWith(CB.SET_VIEW)) {
    if (!isOwnerContext) {
      await tg.answerCallbackQuery(cq.id, "Only the Event Manager can manage settlements.", true);
      return true;
    }
    const [settlementId, pageStr] = data.slice(CB.SET_VIEW.length).split(":");
    const page = Math.max(1, Number.parseInt(pageStr || "1", 10) || 1);
    const s = await settlements.getById(settlementId);
    if (!s) {
      await tg.answerCallbackQuery(cq.id, "Transfer not found.", true);
      return true;
    }
    if (s.status === "SUPERSEDED") {
      await tg.answerCallbackQuery(cq.id, "Balances changed. Refreshing...", true);
      await editToSettlementsPicker(s.event_id, page);
      return true;
    }
    if (s.status === "SETTLED") {
      const remainingOpen = await settlements.countOpenForEvent(s.event_id);
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderSplitDetailClearedCard(s, actorLabel, remainingOpen),
        reply_markup: splitDetailClearedKeyboard({
          settlementId: s.id,
          eventId: s.event_id,
          includeBack: !inRemindersTopic,
          isOwnerContext: true,
          page,
        }),
      });
      await tg.answerCallbackQuery(cq.id);
      return true;
    }

    const { members } = await ledger.calculateEventNetBalances(s.event_id);
    const debtorNet = members.find((m) => m.participantId === s.from_participant_id);
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderIndividualSettlementCard(s, debtorNet),
      reply_markup: individualSettlementKeyboard({
        settlementId: s.id,
        eventId: s.event_id,
        amountPaise: s.amount_paise,
        isMuted: s.is_muted === 1,
        page,
      }),
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Per-Settlement Mute / Unmute Toggle (Owner Only)
  if (data.startsWith(CB.SET_MUTE)) {
    if (!ownerActor) {
      await tg.answerCallbackQuery(cq.id, "Only the Event Manager can mute settlements.", true);
      return true;
    }
    const [settlementId, pageStr] = data.slice(CB.SET_MUTE.length).split(":");
    const page = Math.max(1, Number.parseInt(pageStr || "1", 10) || 1);
    const isMuted = await settlements.toggleMute(settlementId);
    if (isMuted === null) {
      await tg.answerCallbackQuery(cq.id, "Settlement not found.", true);
      return true;
    }

    const s = await settlements.getById(settlementId);
    if (s && s.status === "OPEN") {
      if (inRemindersTopic) {
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          text: renderSplitReminderCard({
            settlementId: s.id,
            eventTag: s.event_tag,
            debtorLabel: s.from_label,
            creditorLabel: s.to_label,
            amountPaise: s.amount_paise,
            createdAt: s.created_at,
            isMuted,
          }),
          reply_markup: splitReminderKeyboard(s.id, s.amount_paise, isMuted),
        });
      } else {
        const { members } = await ledger.calculateEventNetBalances(s.event_id);
        const debtorNet = members.find((m) => m.participantId === s.from_participant_id);
        await tg.safeEditMessageText({
          chat_id: msg.chat.id,
          message_id: msg.message_id,
          text: renderIndividualSettlementCard(s, debtorNet),
          reply_markup: individualSettlementKeyboard({
            settlementId: s.id,
            eventId: s.event_id,
            amountPaise: s.amount_paise,
            isMuted,
            page,
          }),
        });
      }
    }

    await tg.answerCallbackQuery(cq.id, isMuted ? "Muted this settlement" : "Unmuted this settlement");
    return true;
  }

  // Legacy Level 3 Transfer Detail fallback
  if (data.startsWith(CB.NAV_SPLIT)) {
    const settlementId = data.slice(CB.NAV_SPLIT.length);
    const s = await settlements.getById(settlementId);
    if (!s || (activeMirror && activeMirror.event_id !== s.event_id)) {
      await tg.answerCallbackQuery(cq.id, "Transfer not found.", true);
      return true;
    }
    if (s.status === "SUPERSEDED") {
      await tg.answerCallbackQuery(cq.id, "Balances changed. Refreshing...", true);
      await editToSettlementOverview(s.event_id);
      return true;
    }
    if (s.status === "SETTLED") {
      const remainingOpen = await settlements.countOpenForEvent(s.event_id);
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderSplitDetailClearedCard(s, actorLabel, remainingOpen),
        reply_markup: splitDetailClearedKeyboard({
          settlementId: s.id,
          eventId: s.event_id,
          includeBack: !inRemindersTopic,
          isOwnerContext,
          page: 1,
        }),
      });
      await tg.answerCallbackQuery(cq.id);
      return true;
    }

    const { members } = await ledger.calculateEventNetBalances(s.event_id);
    const debtorNet = members.find((m) => m.participantId === s.from_participant_id);
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: renderIndividualSettlementCard(s, debtorNet),
      reply_markup: isOwnerContext
        ? individualSettlementKeyboard({
            settlementId: s.id,
            eventId: s.event_id,
            amountPaise: s.amount_paise,
            isMuted: s.is_muted === 1,
            page: 1,
          })
        : { inline_keyboard: [[{ text: "← Summary", callback_data: `${CB.NAV_SETTLE}${s.event_id}` }]] },
    });
    await tg.answerCallbackQuery(cq.id);
    return true;
  }

  // Shareable Event Report
  if (data.startsWith(CB.TRIP_REPORT)) {
    const eventId = Number.parseInt(data.slice(CB.TRIP_REPORT.length), 10);
    if (!Number.isInteger(eventId) || (activeMirror && activeMirror.event_id !== eventId)) {
      await tg.answerCallbackQuery(cq.id, "Unavailable.", true);
      return true;
    }
    const summary = await ledger.getPoolSummary(eventId);
    if (!summary) {
      await tg.answerCallbackQuery(cq.id, "Event unavailable.", true);
      return true;
    }
    const [{ members, ledgerVersion }, categories] = await Promise.all([
      ledger.calculateEventNetBalances(eventId),
      ledger.getEventCategoryBreakdown(eventId),
    ]);
    const { transfers, parityDeltaPaise, parityAllowed } = computeMinCashFlow(members);
    const openRows = await settlements.syncOpenTransfers(eventId, summary.tag, transfers, ledgerVersion);
    const report = buildShareableTripReport({
      summary,
      categories,
      members,
      transfers: openRows,
      parityDeltaPaise,
      parityAllowed,
    });

    await tg.sendMessage({
      chat_id: msg.chat.id,
      message_thread_id: msg.message_thread_id,
      text: `<pre>${escapeHTML(report)}</pre>`,
      reply_markup: isOwnerContext ? tripReportKeyboard(eventId, true) : undefined,
      silent: true,
    });
    await tg.answerCallbackQuery(cq.id, "Report ready");
    return true;
  }

  // Export Event CSV (Owner only)
  if (data.startsWith(CB.TRIP_CSV)) {
    if (!ownerActor) {
      await tg.answerCallbackQuery(cq.id, "Owner only.", true);
      return true;
    }
    const eventId = Number.parseInt(data.slice(CB.TRIP_CSV.length), 10);
    const evt = await events.getById(eventId, true);
    if (!evt) {
      await tg.answerCallbackQuery(cq.id, "Event not found.", true);
      return true;
    }
    const rows = await ledger.exportTripRows(evt.id);
    const total = rows.reduce((a, r) => a + r.amount_paise, 0);
    await tg.sendTextFile({
      chat_id: msg.chat.id,
      message_thread_id: msg.message_thread_id,
      filename: `wayfare-${evt.tag.replace(/^#/, "").toLowerCase()}.csv`,
      content: buildTripCsv(rows),
      caption: renderCsvExportCaption({
        label: evt.tag,
        rowCount: rows.length,
        rowUnit: "expenses",
        totalPaise: total,
      }),
      silent: true,
    });
    await tg.answerCallbackQuery(cq.id, "CSV exported");
    return true;
  }

  // Mark Paid — STRICTLY OWNER ONLY
  if (data.startsWith(CB.PAY)) {
    if (!ownerActor) {
      await tg.answerCallbackQuery(cq.id, "Only the Event Manager can mark settlements paid.", true);
      return true;
    }
    const [settlementId, pageStr] = data.slice(CB.PAY.length).split(":");
    const page = Math.max(1, Number.parseInt(pageStr || "1", 10) || 1);
    const s = await settlements.getById(settlementId);
    if (!s) {
      await tg.answerCallbackQuery(cq.id, "Settlement not found.", true);
      return true;
    }
    if (s.status !== "OPEN") {
      await tg.answerCallbackQuery(cq.id, s.status === "SETTLED" ? "Already marked paid." : "Balances changed.", true);
      return true;
    }

    const currentVer = await ledger.getEventLedgerVersion(s.event_id);
    if (currentVer !== s.ledger_version) {
      await tg.answerCallbackQuery(cq.id, "Ledger changed. Refreshing summary...", true);
      if (!inRemindersTopic) await editToSettlementOverview(s.event_id);
      return true;
    }

    const changed = await settlements.markPaid(s.id);
    if (!changed) {
      await tg.answerCallbackQuery(cq.id, "Already marked paid.", true);
      return true;
    }

    const remainingOpen = await settlements.countOpenForEvent(s.event_id);
    const clearedText = renderSplitDetailClearedCard(s, actorLabel, remainingOpen);
    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: clearedText,
      reply_markup: splitDetailClearedKeyboard({
        settlementId: s.id,
        eventId: s.event_id,
        includeBack: !inRemindersTopic,
        isOwnerContext: true,
        page,
      }),
    });
    await tg.answerCallbackQuery(cq.id, remainingOpen === 0 ? "All settled" : "Marked paid");

    const mirror = await mirrors.getByEventId(s.event_id);
    ctx.waitUntil(
      Promise.all([
        mirror
          ? sendToEventGroupWithRecovery({ env, tg, ws, mirror, text: clearedText, silent: true })
          : Promise.resolve(),
        refreshEventPinnedDashboards(env, tg, ws, s.event_id),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "SETTLE_PAID",
          actorUserId: actor.id,
          actorLabel,
          refType: "SET",
          refId: s.id,
          details: `cleared ${s.id} (${s.from_label} -> ${s.to_label}, ${formatINR(s.amount_paise)}, ${s.event_tag})`,
        }),
      ])
    );
    return true;
  }

  // Undo Settlement — STRICTLY OWNER ONLY
  if (data.startsWith(CB.UNDO_SET)) {
    if (!ownerActor) {
      await tg.answerCallbackQuery(cq.id, "Only the Event Manager can undo settlements.", true);
      return true;
    }
    const [settlementId, pageStr] = data.slice(CB.UNDO_SET.length).split(":");
    const page = Math.max(1, Number.parseInt(pageStr || "1", 10) || 1);
    const s = await settlements.getById(settlementId);
    if (!s || s.status !== "SETTLED") {
      await tg.answerCallbackQuery(cq.id, "Transfer is already open.", true);
      return true;
    }
    const currentVer = await ledger.getEventLedgerVersion(s.event_id);
    await settlements.undoPaid(s.id, currentVer);
    const { members } = await ledger.calculateEventNetBalances(s.event_id);
    const debtorNet = members.find((m) => m.participantId === s.from_participant_id);

    if (inRemindersTopic) {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderSplitReminderCard({
          settlementId: s.id,
          eventTag: s.event_tag,
          debtorLabel: s.from_label,
          creditorLabel: s.to_label,
          amountPaise: s.amount_paise,
          createdAt: s.created_at,
          isMuted: s.is_muted === 1,
        }),
        reply_markup: splitReminderKeyboard(s.id, s.amount_paise, s.is_muted === 1),
      });
    } else {
      await tg.safeEditMessageText({
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: renderIndividualSettlementCard(s, debtorNet),
        reply_markup: individualSettlementKeyboard({
          settlementId: s.id,
          eventId: s.event_id,
          amountPaise: s.amount_paise,
          isMuted: s.is_muted === 1,
          page,
        }),
      });
    }
    await tg.answerCallbackQuery(cq.id, "Settlement reopened");
    ctx.waitUntil(
      Promise.all([
        refreshEventPinnedDashboards(env, tg, ws, s.event_id),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "SETTLE_UNDO",
          actorUserId: actor.id,
          actorLabel,
          refType: "SET",
          refId: s.id,
          details: `reopened ${s.id} (${formatINR(s.amount_paise)}, ${s.event_tag})`,
        }),
      ])
    );
    return true;
  }

  // Post Reminder to Reminders Topic (Owner only)
  if (data.startsWith(CB.REMIND_SET)) {
    if (!ownerActor) {
      await tg.answerCallbackQuery(cq.id, "Owner only.", true);
      return true;
    }
    const settlementId = data.slice(CB.REMIND_SET.length);
    const s = await settlements.getById(settlementId);
    if (!s || s.status !== "OPEN") {
      await tg.answerCallbackQuery(cq.id, "Transfer is no longer open.", true);
      return true;
    }
    await reminders.createReminder({
      eventId: s.event_id,
      settlementId: s.id,
      kind: "SPLIT_NUDGE",
      title: `${s.from_label} -> ${s.to_label} (${s.event_tag})`,
      amountPaise: s.amount_paise,
    });
    if (ws.supergroup_id && ws.topic_reminders) {
      await tg.sendMessage({
        chat_id: ws.supergroup_id,
        message_thread_id: ws.topic_reminders,
        text: renderSplitReminderCard({
          settlementId: s.id,
          eventTag: s.event_tag,
          debtorLabel: s.from_label,
          creditorLabel: s.to_label,
          amountPaise: s.amount_paise,
          createdAt: s.created_at,
          isMuted: s.is_muted === 1,
        }),
        reply_markup: splitReminderKeyboard(s.id, s.amount_paise, s.is_muted === 1),
        silent: false,
      });
    }
    await reminders.markParticipantsRemindedBatch([s.from_participant_id]);
    await tg.answerCallbackQuery(cq.id, "Posted to Reminders");
    return true;
  }

  // Context-Aware Pool Shortfall Resolution — Owner Only
  if (data.startsWith(CB.SF_KEEP)) {
    if (!ownerActor) {
      await tg.answerCallbackQuery(cq.id, "Owner only.", true);
      return true;
    }
    const token = data.slice(CB.SF_KEEP.length);
    await actions.deletePendingAction(token);
    await tg.deleteOrRedact(msg.chat.id, msg.message_id, `<i>Keeping temporary bucket deficit until deposit is logged.</i>`);
    await tg.answerCallbackQuery(cq.id, "Kept as deficit");
    return true;
  }

  if (data.startsWith(CB.SF_PICK) || data.startsWith(CB.SF_DEP_PICK)) {
    if (!ownerActor) {
      await tg.answerCallbackQuery(cq.id, "Owner only.", true);
      return true;
    }
    const forDeposit = data.startsWith(CB.SF_DEP_PICK);
    const token = data.slice(forDeposit ? CB.SF_DEP_PICK.length : CB.SF_PICK.length);
    const pending = await actions.getPendingAction(token);
    if (!pending) {
      await tg.answerCallbackQuery(cq.id, "Prompt expired.", true);
      return true;
    }
    const payload = JSON.parse(pending.payload_json) as { eventId: number };
    const members = await events.listActiveParticipants(payload.eventId);
    await tg.safeEditReplyMarkup({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      reply_markup: shortfallMemberPickerKeyboard(token, members, forDeposit),
    });
    await tg.answerCallbackQuery(cq.id, forDeposit ? "Select depositor" : "Select who covered shortfall");
    return true;
  }

  if (data.startsWith(CB.SF_SPLIT)) {
    if (!ownerActor) {
      await tg.answerCallbackQuery(cq.id, "Owner only.", true);
      return true;
    }
    const [token, pidStr] = data.slice(CB.SF_SPLIT.length).split(":");
    const pid = Number.parseInt(pidStr, 10);
    const pending = await actions.consumePendingAction(token, cq.from.id);
    if (!pending || !Number.isInteger(pid)) {
      await tg.answerCallbackQuery(cq.id, "Shortfall prompt expired or already resolved.", true);
      return true;
    }

    const payload = JSON.parse(pending.payload_json) as {
      eventId: number;
      txId: string;
      method: KittyMethod;
      kittyPortionPaise: number;
      shortfallPaise: number;
    };
    const origTx = await ledger.getTransaction(payload.txId);
    const coverMember = await events.getParticipantById(pid);
    if (
      !origTx ||
      origTx.is_active !== 1 ||
      origTx.event_id !== payload.eventId ||
      !coverMember ||
      coverMember.event_id !== payload.eventId ||
      coverMember.is_active !== 1
    ) {
      await tg.answerCallbackQuery(cq.id, "Original transaction or member unavailable.", true);
      return true;
    }
    if (payload.kittyPortionPaise + payload.shortfallPaise !== origTx.amount_paise) {
      await tg.answerCallbackQuery(
        cq.id,
        "Expense amount changed since this alert was sent.",
        true
      );
      return true;
    }
    const origSplits = await ledger.getTransactionSplits(origTx.id);
    const splitIds = origSplits.map((s) => s.participant_id);

    const { companionTxId, kittyUpdated } = await ledger.splitShortfallAtomic({
      originalTx: origTx,
      kittyPortionPaise: payload.kittyPortionPaise,
      shortfallPaise: payload.shortfallPaise,
      coverParticipantId: coverMember.id,
      splitParticipantIds: splitIds,
    });

    const updatedOrig = await ledger.getTransaction(origTx.id);
    if (updatedOrig && updatedOrig.source_chat_id && updatedOrig.source_message_id) {
      await renderAndSyncTxCard({
        env,
        tg,
        ws,
        tx: updatedOrig,
        chatId: updatedOrig.source_chat_id,
        messageId: updatedOrig.source_message_id,
      });
    }

    if (kittyUpdated) {
      const comp = await ledger.getTransaction(companionTxId);
      if (comp && ws.supergroup_id && comp.event_id) {
        const compSplits = await ledger.getTransactionSplits(comp.id);
        const evt = await events.getById(comp.event_id);
        if (evt) {
          const compText = renderTripExpenseSlip({
            txId: comp.id,
            amountPaise: comp.amount_paise,
            category: comp.category,
            description: comp.description,
            payerLabel: coverMember.display_name,
            eventTag: evt.tag,
            paymentSource: "PERSONAL",
            paymentMethod: comp.payment_method,
            splitAmountsPaise: compSplits.map((s) => s.amount_paise),
            hasReceipt: false,
          });
          const sent = await tg.sendMessage({
            chat_id: ws.supergroup_id,
            message_thread_id: evt.thread_id,
            text: compText,
            reply_markup: tripSlipOwnerKeyboard({
              txId: comp.id,
              payerLabel: coverMember.display_name,
              paymentSource: "PERSONAL",
              paymentMethod: comp.payment_method,
            }),
            silent: true,
          });
          const mirror = await mirrors.getByEventId(evt.id);
          let mId: number | null = null;
          if (mirror) {
            const mSent = await sendToEventGroupWithRecovery({
              env,
              tg,
              ws,
              mirror,
              text: renderTripExpenseSlip({
                txId: comp.id,
                amountPaise: comp.amount_paise,
                category: comp.category,
                description: comp.description,
                payerLabel: coverMember.display_name,
                eventTag: evt.tag,
                paymentSource: "PERSONAL",
                paymentMethod: comp.payment_method,
                splitAmountsPaise: compSplits.map((s) => s.amount_paise),
                hasReceipt: false,
                forEventGroup: true,
              }),
              replyMarkup: tripSlipMirrorKeyboard({
                txId: comp.id,
                hasReceipt: false,
                paymentSource: "PERSONAL",
                paymentMethod: comp.payment_method,
                canRequestEdit: mirror.mode === "COLLAB" && mirror.is_paused !== 1,
              }),
              silent: true,
            });
            mId = mSent.result?.message_id ?? null;
          }
          await ledger.setTransactionMessages(comp.id, sent.result?.message_id ?? null, mId);
        }
      }
    }

    await tg.deleteOrRedact(
      msg.chat.id,
      msg.message_id,
      `<b>Shortfall Resolved</b> · ${escapeHTML(formatINR(payload.shortfallPaise))} assigned to <code>${escapeHTML(coverMember.display_name)}</code>.`
    );
    await tg.answerCallbackQuery(cq.id, "Shortfall split cleanly");
    ctx.waitUntil(
      Promise.all([
        refreshPinnedDashboard(env, tg, ws),
        refreshEventPinnedDashboards(env, tg, ws, payload.eventId),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "SHORTFALL_SPLIT",
          actorUserId: actor.id,
          actorLabel,
          refType: "TX",
          refId: companionTxId,
          details: `split ${formatINR(payload.shortfallPaise)} shortfall of ${origTx.id} to ${coverMember.display_name}`,
        }),
      ])
    );
    return true;
  }

  if (data.startsWith(CB.SF_DEP_EXEC)) {
    if (!ownerActor) {
      await tg.answerCallbackQuery(cq.id, "Owner only.", true);
      return true;
    }
    const [token, pidStr] = data.slice(CB.SF_DEP_EXEC.length).split(":");
    const pid = Number.parseInt(pidStr, 10);
    const pending = await actions.consumePendingAction(token, cq.from.id);
    if (!pending || !Number.isInteger(pid)) {
      await tg.answerCallbackQuery(cq.id, "Prompt expired.", true);
      return true;
    }
    const payload = JSON.parse(pending.payload_json) as {
      eventId: number;
      method: KittyMethod;
      deficitPaise: number;
    };
    const evt = await events.getById(payload.eventId);
    const member = await events.getParticipantById(pid);
    if (!evt || !member || member.event_id !== evt.id || member.is_active !== 1) {
      await tg.answerCallbackQuery(cq.id, "Event or member unavailable.", true);
      return true;
    }

    const depId = await ledger.recordDeposit(evt.id, member.id, payload.method, payload.deficitPaise);
    const summary = await ledger.getPoolSummary(evt.id);
    const cardText = renderDepositCard({
      depId,
      eventTag: evt.tag,
      depositorLabel: member.display_name,
      custodianName: summary?.custodianName || actorLabel,
      paymentMethod: payload.method,
      amountPaise: payload.deficitPaise,
      upiLeft: summary?.upiLeft ?? 0,
      cashLeft: summary?.cashLeft ?? 0,
    });

    await tg.safeEditMessageText({
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: cardText,
      reply_markup: depositOwnerKeyboard(depId, payload.method),
    });

    const mirror = await mirrors.getByEventId(evt.id);
    ctx.waitUntil(
      (async () => {
        let mId: number | null = null;
        if (mirror) {
          const mSent = await sendToEventGroupWithRecovery({ env, tg, ws, mirror, text: cardText, silent: true });
          mId = mSent.result?.message_id ?? null;
        }
        await ledger.setDepositMessages(depId, msg.message_id, mId);
        await Promise.all([
          refreshEventPinnedDashboards(env, tg, ws, evt.id),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "DEPOSIT",
            actorUserId: actor.id,
            actorLabel,
            refType: "DEP",
            refId: depId,
            details: `logged missing ${formatINR(payload.deficitPaise)} ${payload.method} deposit from ${member.display_name} (${evt.tag})`,
          }),
        ]);
      })()
    );
    await tg.answerCallbackQuery(cq.id, "Deposit logged");
    return true;
  }

  return false;
}
