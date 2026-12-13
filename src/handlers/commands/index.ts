// Wayfare v3.5 — Modular Command Router
// Dispatches Zone 2 Event Group commands and Zone 1 Event Manager domain modules.

import { ActionsRepo } from "../../db/actions";
import { BalanceRepo } from "../../db/balance";
import { BudgetsRepo } from "../../db/budgets";
import { EventsRepo } from "../../db/events";
import { IousRepo } from "../../db/ious";
import { LedgerRepo } from "../../db/ledger";
import { MirrorsRepo } from "../../db/mirrors";
import { RemindersRepo } from "../../db/reminders";
import { SettlementsRepo } from "../../db/settlements";
import { TrackersRepo } from "../../db/trackers";
import { UsersRepo } from "../../db/users";
import { WorkspaceRepo } from "../../db/workspace";
import { displayHandle } from "../../domain/money";
import { isOwner } from "../../services/security";
import { TelegramClient } from "../../services/telegram";
import { Env } from "../../types/env";
import { EventMirrorRecord, MirrorMode, WorkspaceConfig } from "../../types/domain";
import { TelegramMessage } from "../../types/telegram";
import { CommandRepos, OwnerCommandContext } from "./context";
import { handleEventGroupCommand } from "./event-group";
import { handleEventLifecycleCommands } from "./events";
import { handleIouCommands } from "./ious";
import { handleMemberCommands } from "./members";
import { completeMirrorLink } from "./mirror-link";
import { handlePersonalAndWorkspaceCommands } from "./personal";
import { handlePoolAndBudgetCommands } from "./pool";
import { handleTrackerCommands } from "./trackers";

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

  const repos: CommandRepos = {
    users: new UsersRepo(env.DB),
    events: new EventsRepo(env.DB),
    ledger: new LedgerRepo(env.DB),
    settlements: new SettlementsRepo(env.DB),
    actions: new ActionsRepo(env.DB),
    reminders: new RemindersRepo(env.DB),
    mirrors: new MirrorsRepo(env.DB),
    budgets: new BudgetsRepo(env.DB),
    balance: new BalanceRepo(env.DB),
    ious: new IousRepo(env.DB),
    trackers: new TrackersRepo(env.DB),
    wsRepo: new WorkspaceRepo(env.DB),
  };

  // A. Event Group Handshake (/start m_<short> OR /mirror MIR-...) — Owner Only
  if (
    ownerActor &&
    (msg.chat.type === "group" || (msg.chat.type === "supergroup" && String(msg.chat.id) !== ws.supergroup_id))
  ) {
    const firstArg = args[0] || "";
    const pairMatch =
      (cmd === "/start" && firstArg.match(/^m_([A-Z0-9]{6,12})$/i)) ||
      (cmd === "/mirror" && firstArg.match(/^MIR-([A-Z0-9]{6,12})$/i));

    if (pairMatch) {
      const token = `MIR-${pairMatch[1].toUpperCase()}`;
      const pending = await repos.actions.consumePendingAction(token, msg.from.id);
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
      const actor = await repos.users.syncUser(msg.from);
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

  // B. Event Group Chat Commands (Zone 2)
  if (activeMirror) {
    return handleEventGroupCommand({
      msg,
      cmd,
      env,
      tg,
      ctx,
      ws,
      activeMirror,
      ownerActor,
      repos,
    });
  }

  // C. Owner Private Vault Commands (Zone 1)
  if (!ownerActor) return new Response("OK");

  const actor = await repos.users.syncUser(msg.from);
  const actorLabel = displayHandle(actor.username, actor.first_name);
  const c: OwnerCommandContext = {
    msg,
    cmd,
    args,
    threadId,
    env,
    tg,
    ctx,
    ws,
    actor,
    actorLabel,
    repos,
  };

  return (
    (await handlePersonalAndWorkspaceCommands(c)) ??
    (await handleTrackerCommands(c)) ??
    (await handleIouCommands(c)) ??
    (await handleMemberCommands(c)) ??
    (await handlePoolAndBudgetCommands(c)) ??
    (await handleEventLifecycleCommands(c)) ??
    new Response("OK")
  );
}
