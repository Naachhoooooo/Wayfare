// Greedy Min-Cash-Flow Settlement Engine
// Compresses an N-participant debt graph into <= N - 1 transfers while permitting small rounding parities.

import { DEFAULT_ALLOWED_PARITY_PAISE } from "../config/constants";
import { DebtTransfer, ParticipantNet } from "../types/domain";

export interface MinCashFlowResult {
  transfers: DebtTransfer[];
  parityDeltaPaise: number;
  parityAllowed: boolean;
}

export function computeMinCashFlow(
  members: ParticipantNet[],
  maxAllowedParityPaise = DEFAULT_ALLOWED_PARITY_PAISE
): MinCashFlowResult {
  for (const m of members) {
    if (!Number.isSafeInteger(m.balance)) {
      throw new Error(`Non-integer balance for participant ${m.participantId}: ${m.balance}`);
    }
  }

  const parityDeltaPaise = members.reduce((acc, m) => acc + m.balance, 0);
  const tolerance = Math.max(0, Math.trunc(maxAllowedParityPaise));
  const parityAllowed = Math.abs(parityDeltaPaise) <= tolerance;

  if (!parityAllowed) {
    return { transfers: [], parityDeltaPaise, parityAllowed: false };
  }

  const debtors = members
    .filter((m) => m.balance < 0)
    .map((m) => ({ participantId: m.participantId, label: m.label, balance: m.balance }));
  const creditors = members
    .filter((m) => m.balance > 0)
    .map((m) => ({ participantId: m.participantId, label: m.label, balance: m.balance }));

  const transfers: DebtTransfer[] = [];

  while (debtors.length > 0 && creditors.length > 0) {
    debtors.sort((a, b) => a.balance - b.balance || a.participantId - b.participantId);
    creditors.sort((a, b) => b.balance - a.balance || a.participantId - b.participantId);

    const d = debtors[0];
    const c = creditors[0];
    const settleAmt = Math.min(Math.abs(d.balance), c.balance);

    transfers.push({
      fromParticipantId: d.participantId,
      fromLabel: d.label,
      toParticipantId: c.participantId,
      toLabel: c.label,
      amountPaise: settleAmt,
    });

    d.balance += settleAmt;
    c.balance -= settleAmt;

    if (d.balance === 0) debtors.shift();
    if (c.balance === 0) creditors.shift();
  }

  return { transfers, parityDeltaPaise, parityAllowed: true };
}
