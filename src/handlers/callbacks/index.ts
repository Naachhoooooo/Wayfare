import { UsersRepo } from "../../db/users";
import { displayHandle } from "../../domain/money";
import { isOwner } from "../../services/security";
import { TelegramClient } from "../../services/telegram";
import { Env } from "../../types/env";
import { EventMirrorRecord, WorkspaceConfig } from "../../types/domain";
import { TelegramCallbackQuery } from "../../types/telegram";
import { handleDraftCallbacks } from "../drafts";
import { handleAuditCallbacks } from "./audit";
import { handleBalanceCallbacks } from "./balance";
import { handleEventCallbacks } from "./event";
import { handleHubCallbacks } from "./hub";
import { handleIouCallbacks } from "./ious";
import { handleMirrorAndReceiptCallbacks } from "./mirror";
import { handlePoolCallbacks } from "./pool";
import { handleSettingsAndDashboardCallbacks } from "./settings";
import { handleTrackerCallbacks } from "./trackers";
import { handleTxCallbacks } from "./tx";
import { handleTxEditCallbacks } from "./tx-edit";

export async function handleCallbackQuery(
  cq: TelegramCallbackQuery,
  env: Env,
  tg: TelegramClient,
  ctx: ExecutionContext,
  ws: WorkspaceConfig,
  activeMirror: EventMirrorRecord | null
): Promise<Response> {
  const data = cq.data || "";
  const ownerActor = isOwner(env, cq.from.id);

  // Zone security gate: outside an active Event Group, ONLY the owner may invoke callbacks
  if (!ownerActor && !activeMirror) {
    await tg.answerCallbackQuery(cq.id);
    return new Response("OK");
  }

  try {
    const users = new UsersRepo(env.DB);
    const actor = await users.syncUser(cq.from);
    const actorLabel = displayHandle(actor.username, actor.first_name);

    const shared = { cq, data, env, tg, ctx, ws, actor, actorLabel, ownerActor, activeMirror };

    if (await handleAuditCallbacks(shared)) return new Response("OK");
    if (await handleHubCallbacks(shared)) return new Response("OK");
    if (await handleDraftCallbacks(shared)) return new Response("OK");
    if (await handleTxEditCallbacks(shared)) return new Response("OK");
    if (await handleTxCallbacks(shared)) return new Response("OK");
    if (await handleBalanceCallbacks(shared)) return new Response("OK");
    if (await handleIouCallbacks(shared)) return new Response("OK");
    if (await handleEventCallbacks(shared)) return new Response("OK");
    if (await handleMirrorAndReceiptCallbacks(shared)) return new Response("OK");
    if (await handlePoolCallbacks(shared)) return new Response("OK");
    if (await handleTrackerCallbacks(shared)) return new Response("OK");
    if (await handleSettingsAndDashboardCallbacks(shared)) return new Response("OK");

    await tg.answerCallbackQuery(cq.id);
    return new Response("OK");
  } catch (err) {
    console.error("Callback query error:", data, err);
    await tg
      .answerCallbackQuery(cq.id, "Something went wrong — please try again.", true)
      .catch(() => undefined);
    return new Response("OK");
  }
}
