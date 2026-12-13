import { computeMinCashFlow } from "../../domain/mincashflow";
import { buildShareableTripReport } from "../../domain/report";
import { refreshEventPinnedDashboards } from "../../services/dashboard";
import { TelegramClient } from "../../services/telegram";
import { Env } from "../../types/env";
import { EventMirrorRecord, WorkspaceConfig } from "../../types/domain";
import { TelegramMessage } from "../../types/telegram";
import { renderPoolStatusCard, renderSettlementOverviewCard } from "../../ui/cards";
import { escapeHTML } from "../../ui/html";
import { poolStatusKeyboard, settlementOverviewKeyboard } from "../../ui/keyboards";
import { handleEventGroupAddCommand } from "../expenses";
import { CommandRepos } from "./context";

export async function handleEventGroupCommand(params: {
  msg: TelegramMessage;
  cmd: string;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  activeMirror: EventMirrorRecord;
  ownerActor: boolean;
  repos: CommandRepos;
}): Promise<Response> {
  const { msg, cmd, env, tg, ctx, ws, activeMirror, ownerActor, repos } = params;
  const { events, ledger, settlements } = repos;

  if (cmd === "/add") {
    const body = (msg.text || "").replace(/^\/add(?:@\S+)?/i, "").trim();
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

  if (cmd === "/dashboard") {
    await refreshEventPinnedDashboards(env, tg, ws, activeMirror.event_id, {
      targetSurface: "MIRROR",
      repostFresh: true,
      forceRepin: true,
    });
    return new Response("OK");
  }

  if (cmd === "/pool" || cmd === "/status") {
    const summary = await ledger.getPoolSummary(activeMirror.event_id);
    if (!summary) return new Response("OK");
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      text: renderPoolStatusCard(summary),
      reply_markup: poolStatusKeyboard(activeMirror.event_id, false),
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

  // All other commands inside Event Group Chat (including /help) are ignored silently
  return new Response("OK");
}
