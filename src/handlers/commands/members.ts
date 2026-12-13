import { logAuditEvent } from "../../services/audit";
import { refreshEventPinnedDashboards } from "../../services/dashboard";
import { TelegramClient } from "../../services/telegram";
import { renderCommandSyntaxCard, renderMembersPanelCard, renderRetroSplitPromptCard } from "../../ui/cards";
import { escapeHTML } from "../../ui/html";
import { membersPanelKeyboard, retroSplitKeyboard } from "../../ui/keyboards";
import { OwnerCommandContext } from "./context";

export async function handleMemberCommands(c: OwnerCommandContext): Promise<Response | null> {
  const { msg, cmd, args, threadId, env, tg, ctx, ws, actor, actorLabel, repos } = c;
  if (cmd !== "/member" && cmd !== "/members") return null;

  const { actions, events, ledger, users } = repos;
  const evt = threadId ? await events.getByThreadId(threadId) : null;
  if (!evt) {
    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderCommandSyntaxCard({
        command: "/members",
        title: "Manage Event Members",
        syntax: "/members  |  /member add <names>  |  /member merge <alias> <@user>",
        examples: ["/members", "/member add Jo, Viz", "/member merge Jo @joseph"],
        note: "Run this inside an active #Event topic (use /events to see active events).",
      }),
    });
  }

  const sub = (args[0] || "list").toLowerCase();

  if (sub === "add") {
    const rawList = (msg.text || "")
      .replace(/^\/members?(?:@\S+)?\s+add\s*/i, "")
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (rawList.length === 0) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/member add",
          title: `Add Members to ${evt.tag}`,
          syntax: "/member add <name|@username|telegram-id>, ...",
          examples: ["/member add Jo, Viz", "/member add @joseph", "/member add 123456789"],
          note: "Separate multiple names with commas. Supports virtual names, @usernames, and Telegram IDs.",
        }),
      });
    }

    const { added, newlyActivated } = await events.addMembersSmart(evt.id, rawList, users);
    const [all, unmapped] = await Promise.all([
      events.listActiveParticipants(evt.id),
      events.listUnmappedGroupMembers(evt.id),
    ]);

    if (added.length > 0) {
      ctx.waitUntil(
        Promise.all([
          refreshEventPinnedDashboards(env, tg, ws, evt.id),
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
          }),
        ])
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
          actorTelegramId: msg.from!.id,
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
        text: renderCommandSyntaxCard({
          command: "/member remove",
          title: `Remove Active Member from ${evt.tag}`,
          syntax: "/member remove <alias|@username>",
          examples: ["/member remove Jo", "/member remove @joseph"],
          note: "Past expenses and existing ledger balances stay intact.",
        }),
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
      Promise.all([
        refreshEventPinnedDashboards(env, tg, ws, evt.id),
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
        }),
      ])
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
        text: renderCommandSyntaxCard({
          command: "/member merge",
          title: `Link Virtual Alias to Telegram User`,
          syntax: "/member merge <virtual alias> <@username|telegram-id>",
          examples: ["/member merge Jo @joseph", "/member merge Jo 123456789"],
          note: "Moves all past expenses and splits from the virtual alias to the linked Telegram user.",
        }),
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
      Promise.all([
        refreshEventPinnedDashboards(env, tg, ws, evt.id),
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
        }),
      ])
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
