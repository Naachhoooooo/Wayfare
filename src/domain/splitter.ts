// Exact 2-decimal-precision even splitting with zero paise drift and rotating remainder.

import { SplitAllocation } from "../types/domain";

export function splitEvenlyPaise(
  amountPaise: number,
  participantIds: number[],
  rotationSeed = 0
): SplitAllocation[] {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new Error(`Invalid split amount: ${amountPaise}`);
  }

  const uniqueSorted = [...new Set(participantIds)].sort((a, b) => a - b);
  if (uniqueSorted.length === 0) {
    throw new Error("Cannot split expense across zero participants");
  }

  const count = uniqueSorted.length;
  const base = Math.floor(amountPaise / count);
  const remainder = amountPaise % count;
  const offset = Math.abs(Math.trunc(rotationSeed)) % count;

  return uniqueSorted.map((participantId, idx) => {
    const rotatedIdx = (idx - offset + count) % count;
    return {
      participantId,
      amountPaise: base + (rotatedIdx < remainder ? 1 : 0),
    };
  });
}
