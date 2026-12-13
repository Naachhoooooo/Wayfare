// Greedy Min-Cash-Flow Settlement Engine
// Compresses an N-participant debt graph into <= N - 1 transfers with strict 0-paise parity enforcement.

import { DebtTransfer, ParticipantNet } from "../types/domain";

export interface MinCashFlowResult {
  transfers: DebtTransfer[];
  parityDeltaPaise: number; // Must be 0 for a balanced double-entry ledger
}

export function computeMinCashFlow(members: ParticipantNet[]): MinCashFlowResult {
  for (const m of members) {
    if (!Number.isSafeInteger(m.balance)) {
      throw new Error(`Non-integer balance for participant ${m.participantId}: ${m.balance}`);
    }
  }

  const parityDeltaPaise = members.reduce((acc, m) => acc + m.balance, 0);
  if (parityDeltaPaise !== 0) {
    return { transfers: [], parityDeltaPaise };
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

  return { transfers, parityDeltaPaise: 0 };
}
