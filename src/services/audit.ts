import { SOUNDED_AUDIT_ACTIONS } from "../config/constants";
import { Env } from "../types/env";
import { WorkspaceConfig } from "../types/domain";
import { renderAuditLine } from "../ui/cards";
import { auditRestoreKeyboard } from "../ui/keyboards";
import { TelegramClient } from "./telegram";

export async function logAuditEvent(params: {
  env: Env;
  tg: TelegramClient;
  ws: WorkspaceConfig;
  action: string;
  actorUserId: number;
  actorLabel: string;
  details: string;
  refType?: "TX" | "DEP" | "SWP" | "ADJ" | "IOU" | "BAL" | "EVENT" | "SET" | "TRACKER";
  refId?: string;
  includeRestore?: boolean;
}): Promise<void> {
  const { env, tg, ws, action, actorUserId, actorLabel, details, refType, refId, includeRestore } = params;

  try {
    await env.DB.prepare(
      "INSERT INTO audit_logs (action, actor_user_id, ref_type, ref_id, details) VALUES (?, ?, ?, ?, ?)"
    )
      .bind(action, actorUserId, refType ?? null, refId ?? null, `${actorLabel} | ${details}`)
      .run();
  } catch (err) {
    console.error("Failed to insert audit_logs row:", err);
  }

  if (!ws.supergroup_id || !ws.topic_audit_log) return;

  const isSounded = SOUNDED_AUDIT_ACTIONS.has(action);
  const replyMarkup =
    includeRestore &&
    refId &&
    (refType === "TX" ||
      refType === "DEP" ||
      refType === "SWP" ||
      refType === "ADJ" ||
      refType === "IOU" ||
      refType === "BAL")
      ? auditRestoreKeyboard(refType, refId)
      : undefined;

  try {
    await tg.sendMessage({
      chat_id: ws.supergroup_id,
      message_thread_id: ws.topic_audit_log,
      text: renderAuditLine(action, actorLabel, details),
      reply_markup: replyMarkup,
      silent: !isSounded,
    });
  } catch (err) {
    console.error("Failed to mirror audit event to Audit Log topic:", err);
  }
}
