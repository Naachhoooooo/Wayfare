import { SOUNDED_AUDIT_ACTIONS } from "../config/constants";
import { Env } from "../types/env";
import { WorkspaceConfig } from "../types/domain";
import { renderAuditLine } from "../ui/cards";
import { auditRestoreKeyboard, AuditUndoCode, auditUndoKeyboard } from "../ui/keyboards";
import { TelegramClient } from "./telegram";

function deriveDefaultUndoAction(
  action: string,
  refType?: string,
  refId?: string
): { code: AuditUndoCode; ref: string } | null {
  if (!refId) return null;
  if (action === "TX_CREATE" && refType === "TX") return { code: "TX", ref: refId };
  if (action === "BAL_ADD" && refType === "BAL") return { code: "BAL", ref: refId };
  if (action === "IOU_ADD" && refType === "IOU") return { code: "IOU", ref: refId };
  if (action === "DEPOSIT" && refType === "DEP") return { code: "DEP", ref: refId };
  if ((action === "KITTY_SWAP" || action === "POOL_SWAP") && refType === "SWP") {
    return { code: "SWP", ref: refId };
  }
  if (
    refType === "ADJ" &&
    (action === "ADJUSTMENT" || action === "ADJ_CREATE" || action === "BUDGET_CHANGE")
  ) {
    return { code: "ADJ", ref: refId };
  }
  if (action === "SETTLE_PAID" && refType === "SET") return { code: "SET", ref: refId };
  if (action === "TRACKER_CREATE" && refType === "TRACKER") return { code: "TKC", ref: refId };
  if (action === "TRACKER_ARCHIVE" && refType === "TRACKER") return { code: "TKA", ref: refId };
  return null;
}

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
  undoAction?: { code: AuditUndoCode; ref: string } | null;
}): Promise<void> {
  const {
    env,
    tg,
    ws,
    action,
    actorUserId,
    actorLabel,
    details,
    refType,
    refId,
    includeRestore,
    undoAction,
  } = params;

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
  let replyMarkup = undefined;

  if (
    includeRestore &&
    refId &&
    (refType === "TX" ||
      refType === "DEP" ||
      refType === "SWP" ||
      refType === "ADJ" ||
      refType === "IOU" ||
      refType === "BAL")
  ) {
    replyMarkup = auditRestoreKeyboard(refType, refId);
  } else if (undoAction !== null) {
    const resolvedUndo = undoAction ?? deriveDefaultUndoAction(action, refType, refId);
    if (resolvedUndo) {
      replyMarkup = auditUndoKeyboard(resolvedUndo.code, resolvedUndo.ref);
    }
  }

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
