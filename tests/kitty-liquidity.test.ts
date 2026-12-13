import { describe, expect, it } from "vitest";
import { computeMinCashFlow } from "../src/domain/mincashflow";
import { ParticipantNet } from "../src/types/domain";

// Verifies dual-bucket UPI/Cash kitty equations and /kitty swap settlement invariance
function computeBuckets(input: {
  depUpi: number;
  depCash: number;
  spentUpi: number;
  spentCash: number;
  swapUpiToCash: number;
  swapCashToUpi: number;
}) {
  const upiLeft = input.depUpi - input.spentUpi - input.swapUpiToCash + input.swapCashToUpi;
  const cashLeft = input.depCash - input.spentCash - input.swapCashToUpi + input.swapUpiToCash;
  return { upiLeft, cashLeft, totalLeft: upiLeft + cashLeft };
}

describe("Dual-bucket Kitty & /kitty swap invariance", () => {
  it("preserves Total Kitty Left identically across ATM and bank swaps", () => {
    const before = computeBuckets({
      depUpi: 1000000,
      depCash: 500000,
      spentUpi: 240000,
      spentCash: 120000,
      swapUpiToCash: 0,
      swapCashToUpi: 0,
    });
    expect(before).toEqual({ upiLeft: 760000, cashLeft: 380000, totalLeft: 1140000 });

    // /kitty atm 3000 (UPI -> Cash)
    const afterAtm = computeBuckets({
      depUpi: 1000000,
      depCash: 500000,
      spentUpi: 240000,
      spentCash: 120000,
      swapUpiToCash: 300000,
      swapCashToUpi: 0,
    });
    expect(afterAtm).toEqual({ upiLeft: 460000, cashLeft: 680000, totalLeft: 1140000 });
    expect(afterAtm.totalLeft).toBe(before.totalLeft);
  });

  it("reconciles double-entry custodian kitty liability with ₹0.00 parity", () => {
    // 3 members each deposit ₹5,000 into custodian @nachoo (total ₹15,000)
    // Custodian spends ₹6,000 from kitty (split ₹2,000 each) -> ₹9,000 cash left with custodian
    // Custodian must refund ₹3,000 each to Jo and Viz!
    const members: ParticipantNet[] = [
      { participantId: 1, userId: 1, kind: "USER", label: "@nachoo", paidOutOfPocket: 0, kittyDeposited: 500000, kittyHeldNet: -900000, totalShare: 200000, settledDelta: 0, balance: -600000 },
      { participantId: 2, userId: null, kind: "VIRTUAL", label: "Jo", paidOutOfPocket: 0, kittyDeposited: 500000, kittyHeldNet: 0, totalShare: 200000, settledDelta: 0, balance: 300000 },
      { participantId: 3, userId: null, kind: "VIRTUAL", label: "Viz", paidOutOfPocket: 0, kittyDeposited: 500000, kittyHeldNet: 0, totalShare: 200000, settledDelta: 0, balance: 300000 },
    ];
    const res = computeMinCashFlow(members);
    expect(res.parityDeltaPaise).toBe(0);
    expect(res.transfers).toEqual([
      { fromParticipantId: 1, fromLabel: "@nachoo", toParticipantId: 2, toLabel: "Jo", amountPaise: 300000 },
      { fromParticipantId: 1, fromLabel: "@nachoo", toParticipantId: 3, toLabel: "Viz", amountPaise: 300000 },
    ]);
  });
});
