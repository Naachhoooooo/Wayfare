// Equal 2-decimal-precision floor splitting (e.g. ₹1,000 / 3 = ₹333.33 each; ₹0.01 rounding parity tolerated).

import { SplitAllocation } from "../types/domain";

export function splitEvenlyPaise(
  amountPaise: number,
  participantIds: number[],
  _rotationSeed = 0
): SplitAllocation[] {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new Error(`Invalid split amount: ${amountPaise}`);
  }

  const uniqueSorted = [...new Set(participantIds)].sort((a, b) => a - b);
  if (uniqueSorted.length === 0) {
    throw new Error("Cannot split expense across zero participants");
  }

  const base = Math.floor(amountPaise / uniqueSorted.length);
  return uniqueSorted.map((participantId) => ({
    participantId,
    amountPaise: base,
  }));
}

export function splitRoundingParityPaise(amountPaise: number, participantCount: number): number {
  if (participantCount <= 0 || amountPaise <= 0) return 0;
  return amountPaise % participantCount;
}
