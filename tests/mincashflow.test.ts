import { describe, expect, it } from "vitest";
import { computeMinCashFlow } from "../src/domain/mincashflow";
import { ParticipantNet } from "../src/types/domain";

describe("computeMinCashFlow", () => {
  it("compresses 3-party debts into <= N-1 transfers with ₹0.00 parity", () => {
    const members: ParticipantNet[] = [
      { participantId: 1, userId: 1, kind: "USER", label: "@nachoo", paidOutOfPocket: 715000, kittyDeposited: 0, kittyHeldNet: 0, totalShare: 415000, settledDelta: 0, balance: 300000 },
      { participantId: 2, userId: null, kind: "VIRTUAL", label: "Jo", paidOutOfPocket: 355000, kittyDeposited: 0, kittyHeldNet: 0, totalShare: 415000, settledDelta: 0, balance: -60000 },
      { participantId: 3, userId: null, kind: "VIRTUAL", label: "Viz", paidOutOfPocket: 175000, kittyDeposited: 0, kittyHeldNet: 0, totalShare: 415000, settledDelta: 0, balance: -240000 },
    ];

    const res = computeMinCashFlow(members);
    expect(res.parityDeltaPaise).toBe(0);
    expect(res.parityAllowed).toBe(true);
    expect(res.transfers).toEqual([
      { fromParticipantId: 3, fromLabel: "Viz", toParticipantId: 1, toLabel: "@nachoo", amountPaise: 240000 },
      { fromParticipantId: 2, fromLabel: "Jo", toParticipantId: 1, toLabel: "@nachoo", amountPaise: 60000 },
    ]);
  });

  it("allows small rounding parity (e.g. ₹1,000 / 3 = ₹333.33 each) and emits clean transfers", () => {
    // @nachoo paid ₹1,000.00 (100000), each share floored to ₹333.33 (33333) -> +1 paise rounding parity
    const members: ParticipantNet[] = [
      { participantId: 1, userId: 1, kind: "USER", label: "@nachoo", paidOutOfPocket: 100000, kittyDeposited: 0, kittyHeldNet: 0, totalShare: 33333, settledDelta: 0, balance: 66667 },
      { participantId: 2, userId: null, kind: "VIRTUAL", label: "Jo", paidOutOfPocket: 0, kittyDeposited: 0, kittyHeldNet: 0, totalShare: 33333, settledDelta: 0, balance: -33333 },
      { participantId: 3, userId: null, kind: "VIRTUAL", label: "Viz", paidOutOfPocket: 0, kittyDeposited: 0, kittyHeldNet: 0, totalShare: 33333, settledDelta: 0, balance: -33333 },
    ];

    const res = computeMinCashFlow(members);
    expect(res.parityDeltaPaise).toBe(1);
    expect(res.parityAllowed).toBe(true);
    expect(res.transfers).toEqual([
      { fromParticipantId: 2, fromLabel: "Jo", toParticipantId: 1, toLabel: "@nachoo", amountPaise: 33333 },
      { fromParticipantId: 3, fromLabel: "Viz", toParticipantId: 1, toLabel: "@nachoo", amountPaise: 33333 },
    ]);
  });

  it("refuses to emit transfers if ledger parity exceeds allowed rounding tolerance", () => {
    const broken: ParticipantNet[] = [
      { participantId: 1, userId: 1, kind: "USER", label: "@nachoo", paidOutOfPocket: 10000, kittyDeposited: 0, kittyHeldNet: 0, totalShare: 5000, settledDelta: 0, balance: 5000 },
      { participantId: 2, userId: null, kind: "VIRTUAL", label: "Jo", paidOutOfPocket: 0, kittyDeposited: 0, kittyHeldNet: 0, totalShare: 4500, settledDelta: 0, balance: -4500 },
    ];
    const res = computeMinCashFlow(broken);
    expect(res.parityDeltaPaise).toBe(500);
    expect(res.parityAllowed).toBe(false);
    expect(res.transfers).toHaveLength(0);
  });

  it("throws on non-integer balance values", () => {
    const floatMember: ParticipantNet[] = [
      { participantId: 1, userId: 1, kind: "USER", label: "@nachoo", paidOutOfPocket: 0, kittyDeposited: 0, kittyHeldNet: 0, totalShare: 0, settledDelta: 0, balance: 12.5 },
    ];
    expect(() => computeMinCashFlow(floatMember)).toThrow();
  });
});
