import { formatINR } from "../../domain/money";
import { ParticipantNet, SettlementRecord, Tone } from "../../types/domain";
import { escapeHTML, formatISTNow, formatISTTimeOnly, swissTable, SwissTableRow } from "../html";
import { voiceLine } from "../tones";
import { pluralize } from "./helpers";

export function renderSettlementOverviewCard(params: {
  eventTag: string;
  totalSpendPaise: number;
  memberLabels: string[];
  transfers: SettlementRecord[];
  parityDeltaPaise: number;
  parityAllowed?: boolean;
  tone: Tone;
}): string {
  const parityAllowed = params.parityAllowed ?? Math.abs(params.parityDeltaPaise) <= 100;
  const dustText =
    params.parityDeltaPaise === 0
      ? `${formatINR(0)} (Exact)`
      : parityAllowed
        ? `${formatINR(Math.abs(params.parityDeltaPaise))} (Within ₹1.00 parity)`
        : `${formatINR(params.parityDeltaPaise)} (Check Ledger)`;

  const focalHeadline =
    params.transfers.length === 0
      ? `<b>All Settled</b>  <i>${escapeHTML(formatINR(params.totalSpendPaise))} total spend</i>`
      : `<b>${pluralize(params.transfers.length, "Pending Transfer", "Pending Transfers")}</b>  <i>${escapeHTML(formatINR(params.totalSpendPaise))} spend</i>`;

  const transferLines = params.transfers
    .map(
      (t, idx) =>
        `${idx + 1}. <code>${escapeHTML(t.from_label)}</code> → <code>${escapeHTML(t.to_label)}</code> · <b>${escapeHTML(formatINR(t.amount_paise))}</b>${t.is_muted ? " <i>(Muted)</i>" : ""}`
    )
    .join("\n");

  const transferSection =
    params.transfers.length > 0
      ? [
          ``,
          `<b>Pending Transfers</b>`,
          params.transfers.length > 6
            ? `<blockquote expandable>${transferLines}</blockquote>`
            : transferLines,
        ]
      : [];

  const footer =
    params.transfers.length === 0
      ? `<i>${voiceLine(params.tone, "settled_clean")}</i>`
      : `<i>Tap Settlements to open and clear each pending transfer.</i>`;

  return [
    `<b>Settlement Summary</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    ``,
    focalHeadline,
    `<i>${pluralize(params.memberLabels.length, "Event Member", "Event Members")} · Rounding Dust: ${escapeHTML(dustText)}</i>`,
    ...transferSection,
    ``,
    footer,
    `<i>Updated ${escapeHTML(formatISTTimeOnly())}</i>`,
  ].join("\n");
}

export function renderSettlementsListCard(params: {
  eventTag: string;
  totalCount: number;
  page: number;
  totalPages: number;
}): string {
  if (params.totalCount === 0) {
    return [
      `<b>Pending Settlements</b> · <code>${escapeHTML(params.eventTag)}</code>`,
      ``,
      `<b>All Settled</b>`,
      `<i>No pending transfers remain for this event.</i>`,
    ].join("\n");
  }

  const pageSuffix = params.totalPages > 1 ? `  <i>Page ${params.page} of ${params.totalPages}</i>` : "";

  return [
    `<b>Pending Settlements</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    ``,
    `<b>${pluralize(params.totalCount, "Transfer", "Transfers")}</b>${pageSuffix}`,
    `<i>Select a transfer below to view details, mark paid, or mute.</i>`,
  ].join("\n");
}

export function renderIndividualSettlementCard(
  settlement: SettlementRecord,
  debtorNet?: ParticipantNet
): string {
  const muteSuffix = settlement.is_muted ? ` · <i>Muted</i>` : "";

  const breakdownRows: SwissTableRow[] = debtorNet
    ? [
        { label: "Out of Pocket", value: formatINR(debtorNet.paidOutOfPocket) },
        { label: "Pool Deposited", value: formatINR(debtorNet.kittyDeposited) },
        { label: "Pool Held (Net)", value: formatINR(debtorNet.kittyHeldNet) },
        { label: "Event Share", value: `-${formatINR(debtorNet.totalShare)}` },
        { label: "Settled So Far", value: formatINR(debtorNet.settledDelta) },
        "---",
        { label: "Net Balance", value: formatINR(debtorNet.balance) },
      ]
    : [{ label: "Event", value: settlement.event_tag }];

  return [
    `<b>Settlement</b> · <code>${escapeHTML(settlement.id)}</code>${muteSuffix}`,
    ``,
    `<b>${escapeHTML(formatINR(settlement.amount_paise))}</b>`,
    `<code>${escapeHTML(settlement.from_label)}</code> → <code>${escapeHTML(settlement.to_label)}</code>  <i>(${escapeHTML(settlement.event_tag)})</i>`,
    ``,
    swissTable(breakdownRows),
  ].join("\n");
}

export function renderSplitDetailClearedCard(
  settlement: SettlementRecord,
  markedByLabel: string,
  remainingOpenCount?: number
): string {
  const lines = [
    `<b>Settlement Cleared</b> · <code>${escapeHTML(settlement.id)}</code>`,
    ``,
    `<s><b>${escapeHTML(formatINR(settlement.amount_paise))}</b> · ${escapeHTML(settlement.from_label)} → ${escapeHTML(settlement.to_label)}</s>`,
    ``,
    swissTable([
      { label: "Event", value: settlement.event_tag },
      { label: "Marked Paid", value: markedByLabel },
      { label: "Cleared At", value: formatISTNow() },
    ]),
  ];

  if (typeof remainingOpenCount === "number") {
    lines.push(
      remainingOpenCount === 0
        ? `<i>Event fully settled — zero transfers remaining.</i>`
        : `<i>${pluralize(remainingOpenCount, "transfer", "transfers")} remaining.</i>`
    );
  }

  return lines.join("\n");
}
