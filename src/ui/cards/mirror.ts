import { formatINR } from "../../domain/money";
import { EventMirrorRecord, MirrorMode, Tone } from "../../types/domain";
import { escapeHTML, formatISTNow, formatISTTimeOnly, swissTable } from "../html";
import { voiceLine } from "../tones";

export function renderMirrorPairingCard(params: {
  eventTag: string;
  token: string;
  mode: MirrorMode;
}): string {
  const modeLabel = params.mode === "COLLAB" ? "Collab" : "Read-Only";
  const modeNote =
    params.mode === "COLLAB"
      ? `Event members submit via /add or receipt replies; Event Manager verifies.`
      : `Event members view live updates; only the Event Manager logs.`;

  return [
    `<b>Link Event Group</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Mode", value: modeLabel },
      { label: "Pairing Code", value: params.token },
      { label: "Expires", value: "120 seconds" },
    ]),
    `<i>${modeNote}</i>`,
    `<i>Tap Select Event Group below, or send /mirror ${escapeHTML(params.token)} inside the Event Group.</i>`,
  ].join("\n");
}

export function renderMirrorActiveCard(eventTag: string, mirror: EventMirrorRecord): string {
  const modeLabel = mirror.mode === "COLLAB" ? "Collab" : "Read-Only";
  return [
    `<b>Event Group Connected</b> · <code>${escapeHTML(eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Event Group", value: mirror.mirror_title },
      { label: "Chat ID", value: mirror.mirror_chat_id },
      { label: "Mode", value: modeLabel },
      { label: "Status", value: "Live" },
    ]),
  ].join("\n");
}

export function renderMirrorTestCard(eventTag: string, mirror: EventMirrorRecord): string {
  const modeLabel = mirror.mode === "COLLAB" ? "Collab" : "Read-Only";
  return [
    `<b>Wayfare Connection Test</b> · <code>${escapeHTML(eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Status", value: "Connected & Ready" },
      { label: "Mode", value: modeLabel },
      { label: "Checked At", value: formatISTTimeOnly() },
    ]),
    `<i>Live updates from ${escapeHTML(eventTag)} are mirroring here normally.</i>`,
  ].join("\n");
}

export function renderMirrorModeNotice(eventTag: string, mode: MirrorMode): string {
  if (mode === "COLLAB") {
    return [
      `<b>${escapeHTML(eventTag)}</b> · Collab Mode On`,
      `Submit expenses with <code>/add 1200 dinner</code> or reply to any slip with a receipt <i>(verified by the Event Manager before posting)</i>.`,
    ].join("\n");
  }
  return [
    `<b>${escapeHTML(eventTag)}</b> · Read-Only Mode On`,
    `Event member submissions paused. Live updates and balances continue mirroring here.`,
  ].join("\n");
}

export function renderPendingReceiptVerifyCaption(params: {
  txId: string;
  amountPaise: number;
  description: string;
  eventTag: string;
  submitterLabel: string;
}): string {
  return [
    `<b>Pending Receipt</b> · <code>${escapeHTML(params.txId)}</code>`,
    `<i>Submitted in Event Group by ${escapeHTML(params.submitterLabel)}</i>`,
    ``,
    swissTable([
      { label: "Amount", value: formatINR(params.amountPaise) },
      { label: "Item", value: params.description },
      { label: "Event", value: params.eventTag },
    ]),
  ].join("\n");
}

export function renderReceiptIndexCaption(params: {
  txId: string;
  amountPaise: number;
  description: string;
  scope: string;
  payerLabel: string;
}): string {
  return [
    `<b>Receipt</b> · <code>${escapeHTML(params.txId)}</code>`,
    ``,
    swissTable([
      { label: "Amount", value: formatINR(params.amountPaise) },
      { label: "Item", value: params.description },
      { label: "Scope", value: params.scope },
      { label: "Paid By", value: params.payerLabel },
      { label: "Archived", value: formatISTNow() },
    ]),
  ].join("\n");
}

export function renderReceiptArchivedReply(txId: string, tone: Tone): string {
  return [
    `<b>Receipt Archived</b> · <code>${escapeHTML(txId)}</code>`,
    `<i>${voiceLine(tone, "receipt_archived")}</i>`,
  ].join("\n");
}
