import { describe, expect, it } from "vitest";
import { escapeHTML, previousYearMonth } from "../src/ui/html";
import {
  auditRestoreKeyboard,
  categoryPickerKeyboard,
  dashboardKeyboard,
  depositOwnerKeyboard,
  expenseShortfallKeyboard,
  mirrorActiveKeyboard,
  mirrorPairingKeyboard,
  personalSlipKeyboard,
  poolStatusKeyboard,
  receiptVerifyKeyboard,
  settlementOverviewKeyboard,
  splitDetailUnpaidKeyboard,
  swapOwnerKeyboard,
  tripSlipMirrorKeyboard,
  tripSlipOwnerKeyboard,
} from "../src/ui/keyboards";
import { InlineKeyboardMarkup } from "../src/types/telegram";

function assertAllCallbackDataWithin64Bytes(markup: InlineKeyboardMarkup) {
  for (const row of markup.inline_keyboard) {
    for (const btn of row) {
      if (btn.callback_data) {
        const len = new TextEncoder().encode(btn.callback_data).length;
        expect(len, `callback_data "${btn.callback_data}" exceeded 64B`).toBeLessThanOrEqual(64);
      }
    }
  }
}

describe("Telegram 64-byte callback_data limit & HTML escaping", () => {
  it("enforces <= 64 UTF-8 bytes across every keyboard builder with 8-char IDs", () => {
    const sampleTx = "TX-84K2A9P3";
    const sampleSet = "SET-77B2D4M9";
    const sampleMir = "MIR-8K2M9P3A";
    const sampleAct = "ACT-99Z8Y7X6";

    const boards: InlineKeyboardMarkup[] = [
      dashboardKeyboard(3),
      personalSlipKeyboard(sampleTx, "UPI", "https://t.me/c/123456789/99"),
      tripSlipOwnerKeyboard({ txId: sampleTx, payerLabel: "Jo", paymentSource: "PERSONAL", paymentMethod: "UPI" }),
      tripSlipOwnerKeyboard({ txId: sampleTx, payerLabel: "Jo", paymentSource: "KITTY", paymentMethod: "CASH", pendingApproval: true }),
      tripSlipMirrorKeyboard({ txId: sampleTx, hasReceipt: true }),
      categoryPickerKeyboard(sampleTx),
      depositOwnerKeyboard("DEP-48A2C9K1", "UPI"),
      swapOwnerKeyboard("SWP-72K9M4B1"),
      auditRestoreKeyboard("TX", sampleTx),
      expenseShortfallKeyboard({ token: sampleAct, shortfallPaise: 50000, custodianId: 999, custodianName: "@nachoo" }),
      poolStatusKeyboard(9999),
      settlementOverviewKeyboard(9999, [
        {
          id: sampleSet,
          event_id: 9999,
          event_tag: "#Goa2026",
          from_participant_id: 2,
          from_label: "Viz",
          to_participant_id: 1,
          to_label: "@nachoo",
          amount_paise: 240000,
          status: "OPEN",
          ledger_version: 5,
          settled_at: null,
          created_at: "2026-11-24 00:00:00",
        },
      ]),
      splitDetailUnpaidKeyboard({ settlementId: sampleSet, eventId: 9999, amountPaise: 240000, isOwnerContext: true }),
      mirrorPairingKeyboard({ token: sampleMir, mode: "READ_ONLY", botUsername: "wayfare_test_bot" }),
      mirrorActiveKeyboard(9999, "COLLAB"),
      receiptVerifyKeyboard(sampleAct),
    ];

    for (const b of boards) {
      assertAllCallbackDataWithin64Bytes(b);
    }
  });

  it("escapes HTML special characters including double quotes", () => {
    expect(escapeHTML(`<a href="x">&test</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;test&lt;/a&gt;");
  });

  it("computes previousYearMonth safely across January rollover", () => {
    expect(previousYearMonth("2026-01")).toBe("2025-12");
    expect(previousYearMonth("2026-11")).toBe("2026-10");
  });
});
