import { UNDO_TTL_SECONDS } from "../../config/constants";
import { groupIousByPerson, iouRemainingPaise } from "../../db/ious";
import { parseLentCommand, parseRepaidCommand } from "../../domain/iou-parser";
import { formatINR } from "../../domain/money";
import { logAuditEvent } from "../../services/audit";
import { refreshPinnedDashboard } from "../../services/dashboard";
import { TelegramClient } from "../../services/telegram";
import {
  renderCommandSyntaxCard,
  renderIouPersonCard,
  renderIouRecordedCard,
  renderIouRepaymentAppliedCard,
  renderOwedListCard,
} from "../../ui/cards";
import { escapeHTML, istDateString } from "../../ui/html";
import {
  iouPersonDetailKeyboard,
  iouRecordedKeyboard,
  iouRepaymentUndoKeyboard,
  owedPickerKeyboard,
} from "../../ui/keyboards";
import { OwnerCommandContext } from "./context";

export async function handleIouCommands(c: OwnerCommandContext): Promise<Response | null> {
  const { msg, cmd, args, threadId, env, tg, ctx, ws, actor, actorLabel, repos } = c;
  const { actions, ious, reminders } = repos;

  if (cmd === "/lent") {
    const body = (msg.text || "").replace(/^\/lent(?:@\S+)?/i, "").trim();
    const parsed = parseLentCommand(body);
    if (!parsed) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/lent",
          title: "Record Money Someone Owes You",
          syntax: "/lent <person> <amount> [reason] [cash|upi|card]",
          examples: [
            "/lent Jo 1500 flight tickets",
            "/lent @rahul 800 dinner cash",
            "/lent Maya 450 cab",
          ],
          note: "Tracked separately from your monthly personal spend. Defaults to UPI.",
        }),
      });
    }

    const record = await ious.create({
      personLabel: parsed.personLabel,
      amountPaise: parsed.amountPaise,
      paymentMethod: parsed.paymentMethod,
      note: parsed.note,
      lentDate: istDateString(0),
    });

    const sent = await tg.sendMessage({
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderIouRecordedCard(record),
      reply_markup: iouRecordedKeyboard(record),
      silent: true,
    });

    ctx.waitUntil(
      Promise.all([
        sent.ok && sent.result?.message_id
          ? ious.setMessages(record.id, String(msg.chat.id), sent.result.message_id)
          : Promise.resolve(),
        refreshPinnedDashboard(env, tg, ws),
        logAuditEvent({
          env,
          tg,
          ws,
          action: "IOU_ADD",
          actorUserId: actor.id,
          actorLabel,
          refType: "IOU",
          refId: record.id,
          details: `lent ${formatINR(record.amount_paise)} to ${record.person_label} (${record.note})`,
        }),
      ])
    );

    return new Response("OK");
  }

  if (cmd === "/owed") {
    const filterPerson = args.join(" ").trim() || undefined;
    const openIous = await ious.listOpen(filterPerson);

    if (filterPerson && openIous.length > 0) {
      const grouped = groupIousByPerson(openIous);
      if (grouped.length === 1) {
        const person = grouped[0];
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: renderIouPersonCard({ personLabel: person.personLabel, ious: openIous }),
          reply_markup: iouPersonDetailKeyboard({
            personKey: person.personKey,
            ious: openIous,
            page: 1,
          }),
        });
      }
    }

    const { markup, page, totalPages } = owedPickerKeyboard({ ious: openIous, page: 1 });

    return TelegramClient.webhookResponse("sendMessage", {
      chat_id: msg.chat.id,
      message_thread_id: threadId,
      text: renderOwedListCard({ ious: openIous, filterPerson, page, totalPages }),
      reply_markup: markup,
    });
  }

  if (cmd === "/repaid") {
    const body = (msg.text || "").replace(/^\/repaid(?:@\S+)?/i, "").trim();
    const parsed = parseRepaidCommand(body);
    if (!parsed) {
      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderCommandSyntaxCard({
          command: "/repaid",
          title: "Log Partial or Full IOU Repayment",
          syntax: "/repaid <person|IOU-ID> <amount|all>",
          examples: ["/repaid Jo 500", "/repaid Jo all", "/repaid IOU-AB12CD 500"],
          note: "Applies FIFO across oldest open IOUs for a person (with 1-tap Undo Repayment).",
        }),
      });
    }

    if (parsed.iouId) {
      const existing = await ious.getById(parsed.iouId);
      if (!existing || existing.status !== "OPEN") {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `Open IOU <code>${escapeHTML(parsed.iouId)}</code> not found.`,
        });
      }

      const rem = iouRemainingPaise(existing);
      const repayPaise = parsed.fullClear ? rem : (parsed.amountPaise ?? 0);
      const res = await ious.applyRepaymentToId(existing.id, repayPaise);
      if (!res) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `Could not apply repayment to <code>${escapeHTML(parsed.iouId)}</code>.`,
        });
      }

      const remainingForPerson = (await ious.listOpenByPersonKey(existing.person_key)).reduce(
        (sum, item) => sum + iouRemainingPaise(item),
        0
      );

      const undoToken = await actions.stagePendingAction({
        actionType: "UNDO_IOU_REPAY",
        actorTelegramId: actor.telegram_id,
        payload: {
          personLabel: res.updated.person_label,
          appliedPaise: res.appliedPaise,
          snapshots: res.snapshots,
        },
        ttlSeconds: UNDO_TTL_SECONDS,
      });

      ctx.waitUntil(
        Promise.all([
          res.updated.status === "SETTLED"
            ? reminders.clearByIouId(res.updated.id)
            : Promise.resolve(),
          refreshPinnedDashboard(env, tg, ws),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "IOU_REPAY",
            actorUserId: actor.id,
            actorLabel,
            refType: "IOU",
            refId: res.updated.id,
            details: `${res.updated.person_label} repaid ${formatINR(res.appliedPaise)} on ${res.updated.id}`,
            undoAction: { code: "ACT", ref: undoToken },
          }),
        ])
      );

      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderIouRepaymentAppliedCard({
          personLabel: res.updated.person_label,
          appliedPaise: res.appliedPaise,
          remainingForPersonPaise: remainingForPerson,
          settledCount: res.updated.status === "SETTLED" ? 1 : 0,
          iouId: res.updated.id,
        }),
        reply_markup: iouRepaymentUndoKeyboard(undoToken),
      });
    }

    if (parsed.personQuery) {
      const resolved = await ious.resolveOpenPersonForRepayment(parsed.personQuery);
      if (resolved.status === "NONE") {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `No open IOUs found for <code>${escapeHTML(parsed.personQuery)}</code>.`,
        });
      }
      if (resolved.status === "AMBIGUOUS") {
        const names = resolved.candidates.map((c) => `<b>${escapeHTML(c)}</b>`).join(", ");
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `Multiple open IOUs matched <code>${escapeHTML(parsed.personQuery)}</code>: ${names}.\n\n<i>Please specify the full name or use an IOU ID.</i>`,
        });
      }

      const totalOpen = resolved.ious.reduce((sum, item) => sum + iouRemainingPaise(item), 0);
      const repayPaise = parsed.fullClear ? totalOpen : (parsed.amountPaise ?? 0);
      const res = await ious.applyRepaymentByPerson(resolved.personKey, repayPaise);
      if (!res) {
        return TelegramClient.webhookResponse("sendMessage", {
          chat_id: msg.chat.id,
          message_thread_id: threadId,
          text: `No open IOUs found for <code>${escapeHTML(parsed.personQuery)}</code>.`,
        });
      }

      const undoToken = await actions.stagePendingAction({
        actionType: "UNDO_IOU_REPAY",
        actorTelegramId: actor.telegram_id,
        payload: {
          personLabel: res.personLabel,
          appliedPaise: res.appliedPaise,
          snapshots: res.snapshots,
        },
        ttlSeconds: UNDO_TTL_SECONDS,
      });

      ctx.waitUntil(
        Promise.all([
          ...res.settledIds.map((id) => reminders.clearByIouId(id)),
          refreshPinnedDashboard(env, tg, ws),
          logAuditEvent({
            env,
            tg,
            ws,
            action: "IOU_REPAY",
            actorUserId: actor.id,
            actorLabel,
            refType: "IOU",
            refId: res.updatedIds[0],
            details: `${res.personLabel} repaid ${formatINR(res.appliedPaise)} (${res.updatedIds.join(", ")})`,
            undoAction: { code: "ACT", ref: undoToken },
          }),
        ])
      );

      return TelegramClient.webhookResponse("sendMessage", {
        chat_id: msg.chat.id,
        message_thread_id: threadId,
        text: renderIouRepaymentAppliedCard({
          personLabel: res.personLabel,
          appliedPaise: res.appliedPaise,
          remainingForPersonPaise: res.remainingForPersonPaise,
          settledCount: res.settledCount,
          iouId: res.updatedIds.length === 1 ? res.updatedIds[0] : undefined,
        }),
        reply_markup: iouRepaymentUndoKeyboard(undoToken),
      });
    }
  }

  return null;
}
