import { formatINR } from "../../domain/money";
import { EventMirrorRecord, EventRecord, MirrorMode } from "../../types/domain";
import { escapeHTML, formatISTNow, formatISTTimeOnly, swissTable, SwissTableRow } from "../html";

export function formatMirrorModeLabel(mode: MirrorMode): string {
  return mode === "COLLAB" ? "Collaborative" : "Manager Only";
}

export function renderMirrorHubCard(
  items: { event: EventRecord; mirror: EventMirrorRecord | null }[]
): string {
  if (items.length === 0) {
    return [
      `<b>⧉ Mirror Manager</b> · <code>0 events</code>`,
      ``,
      `<i>No active events yet. Create a #Topic in your Supergroup to start an event, then link it to an external Event Group here.</i>`,
    ].join("\n");
  }

  const linkedCount = items.filter((i) => i.mirror !== null).length;
  const rows: SwissTableRow[] = items.slice(0, 10).map(({ event, mirror }) => {
    if (!mirror) {
      return { label: event.tag, value: "Not Linked" };
    }
    const status =
      mirror.is_paused === 1
        ? "Paused"
        : mirror.mode === "COLLAB"
          ? "Live · Collab"
          : "Live · Manager";
    return { label: event.tag, value: status };
  });

  return [
    `<b>⧉ Mirror Manager</b> · <code>${linkedCount}/${items.length} linked</code>`,
    ``,
    swissTable(rows),
    ``,
    `<i>Select an event below to link/unlink its group chat, pause sync, or switch Manager Only / Collaborative mode.</i>`,
  ].join("\n");
}

export function renderMirrorPairingCard(params: {
  eventTag: string;
  token: string;
  mode: MirrorMode;
}): string {
  const modeLabel = formatMirrorModeLabel(params.mode);
  const modeNote =
    params.mode === "COLLAB"
      ? `Members can log new expenses and request edits on amount, note, or category — all forwarded to this topic for your approval.`
      : `Only the Event Manager logs and edits changes; members view live updates in the Event Group.`;

  return [
    `<b>⧉ Link Event Group</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Sync Mode", value: modeLabel },
      { label: "Member Edits", value: params.mode === "COLLAB" ? "Approval Required" : "Blocked" },
      { label: "Pairing Code", value: params.token },
      { label: "Expires", value: "120 seconds" },
    ]),
    ``,
    `<i>${modeNote}</i>`,
    `<i>Tap Link Event Group below, or send /mirror ${escapeHTML(params.token)} inside the Event Group.</i>`,
  ].join("\n");
}

export function renderMirrorActiveCard(eventTag: string, mirror: EventMirrorRecord): string {
  const modeLabel = formatMirrorModeLabel(mirror.mode);
  const isPaused = mirror.is_paused === 1;
  const statusLabel = isPaused ? "Paused" : "Live";
  const memberPolicy = isPaused
    ? "Paused"
    : mirror.mode === "COLLAB"
      ? "Log & Edit (Approval)"
      : "Manager Only";

  const lines = [
    `<b>⧉ Mirror Control</b> · <code>${escapeHTML(eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Event Group", value: mirror.mirror_title },
      { label: "Chat ID", value: mirror.mirror_chat_id },
      "---",
      { label: "Sync Status", value: statusLabel },
      { label: "Sync Mode", value: modeLabel },
      { label: "Member Access", value: memberPolicy },
    ]),
  ];

  if (isPaused) {
    lines.push(
      ``,
      `<i>Mirroring is paused. Outbound updates and member submissions are on hold until you tap Resume Sync.</i>`
    );
  } else if (mirror.mode === "COLLAB") {
    lines.push(
      ``,
      `<i>Collaborative mode: group members can log expenses and request edits (amount, note, category) for your approval.</i>`
    );
  } else {
    lines.push(
      ``,
      `<i>Manager Only mode: only you control ledger changes; members see live read-only updates.</i>`
    );
  }
  return lines.join("\n");
}

export function renderMirrorUnlinkConfirmCard(eventTag: string, mirror: EventMirrorRecord): string {
  return [
    `<b>⧉ Unlink Event Group?</b> · <code>${escapeHTML(eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Event Group", value: mirror.mirror_title },
      { label: "Chat ID", value: mirror.mirror_chat_id },
      { label: "Vault Data", value: "Kept Intact" },
    ]),
    ``,
    `<i>Wayfare will stop mirroring and leave the Event Group. All expenses, pools, and settlements remain safely stored in your private #Event topic.</i>`,
  ].join("\n");
}

export function renderMirrorTestCard(eventTag: string, mirror: EventMirrorRecord): string {
  const modeLabel = formatMirrorModeLabel(mirror.mode);
  const statusLabel = mirror.is_paused === 1 ? "Connected (Sync Paused)" : "Connected & Ready";
  return [
    `<b>Wayfare Connection Test</b> · <code>${escapeHTML(eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Status", value: statusLabel },
      { label: "Sync Mode", value: modeLabel },
      { label: "Checked At", value: formatISTTimeOnly() },
    ]),
    `<i>Connection between ${escapeHTML(eventTag)} and this Event Group is healthy.</i>`,
  ].join("\n");
}

export function renderMirrorModeNotice(eventTag: string, mode: MirrorMode): string {
  if (mode === "COLLAB") {
    return [
      `<b>${escapeHTML(eventTag)}</b> · Collaborative Mode On`,
      `Members can log expenses via <code>/add</code>, attach receipts, or tap <b>Request Edit</b> on any slip <i>(all changes require Event Manager approval)</i>.`,
    ].join("\n");
  }
  return [
    `<b>${escapeHTML(eventTag)}</b> · Event Manager Only Mode`,
    `Only the Event Manager can log or edit expenses. Live updates and balances continue mirroring here.`,
  ].join("\n");
}

export function renderMirrorPauseNotice(eventTag: string, paused: boolean): string {
  if (paused) {
    return [
      `<b>${escapeHTML(eventTag)}</b> · Live Sync Paused`,
      `<i>Mirroring and member submissions are temporarily paused by the Event Manager.</i>`,
    ].join("\n");
  }
  return [
    `<b>${escapeHTML(eventTag)}</b> · Live Sync Resumed`,
    `<i>Live updates from ${escapeHTML(eventTag)} are active again.</i>`,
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

export function renderReceiptArchivedReply(txId: string): string {
  return [
    `<b>Receipt Archived</b> · <code>${escapeHTML(txId)}</code>`,
    `<i>Moved to Receipts and cleared from chat.</i>`,
  ].join("\n");
}
