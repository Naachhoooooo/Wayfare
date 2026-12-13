// Deterministic Parser for Personal IOU Commands (/lent and /repaid)
// Integer-paise accurate, ReDoS-safe, handles natural argument ordering.

import { PaymentMethod } from "../types/domain";
import { parseRupeesToPaise } from "./money";

export interface ParsedLentInput {
  personLabel: string;
  amountPaise: number;
  paymentMethod: PaymentMethod;
  note: string;
}

export interface ParsedRepaidInput {
  iouId?: string;
  personQuery?: string;
  amountPaise?: number;
  fullClear: boolean;
}

const AMOUNT_TOKEN_RX = /^(?:₹|rs\.?|inr)?(\d[\d,]*(?:\.\d{1,2})?k?)(?:\/-)?$/i;
const IOU_ID_RX = /^IOU-[A-Z0-9]{6,12}$/i;

function extractMethodToken(token: string): PaymentMethod | null {
  const lower = token.toLowerCase();
  if (lower === "cash") return "CASH";
  if (lower === "card") return "CARD";
  if (lower === "upi" || lower === "gpay" || lower === "phonepe" || lower === "paytm") return "UPI";
  return null;
}

function tryParseAmountToken(token: string): number {
  const match = token.match(AMOUNT_TOKEN_RX);
  if (!match) return 0;
  return parseRupeesToPaise(match[1]);
}

export function parseLentCommand(rawBody: string): ParsedLentInput | null {
  const tokens = rawBody.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;

  let paymentMethod: PaymentMethod = "UPI";
  const remaining: string[] = [];
  for (const tok of tokens) {
    const method = extractMethodToken(tok);
    if (method && remaining.length > 0) {
      paymentMethod = method;
      continue;
    }
    remaining.push(tok);
  }

  if (remaining.length < 2) return null;

  // Support both "/lent Jo 1500 dinner" and "/lent 1500 Jo dinner"
  let amountIdx = -1;
  let amountPaise = 0;

  const firstAmt = tryParseAmountToken(remaining[0]);
  const secondAmt = tryParseAmountToken(remaining[1]);

  if (secondAmt > 0) {
    amountIdx = 1;
    amountPaise = secondAmt;
  } else if (firstAmt > 0) {
    amountIdx = 0;
    amountPaise = firstAmt;
  } else {
    for (let i = 2; i < remaining.length; i++) {
      const amt = tryParseAmountToken(remaining[i]);
      if (amt > 0) {
        amountIdx = i;
        amountPaise = amt;
        break;
      }
    }
  }

  if (amountIdx === -1 || amountPaise <= 0) return null;

  const withoutAmount = remaining.filter((_, i) => i !== amountIdx);
  if (withoutAmount.length === 0) return null;

  const rawPerson = withoutAmount[0].replace(/[,:;]+$/, "");
  if (!rawPerson || !/[a-zA-Z0-9]/.test(rawPerson)) return null;

  const note = withoutAmount
    .slice(1)
    .join(" ")
    .replace(/^(?:for|on|-|—)\s+/i, "")
    .trim();

  return {
    personLabel: rawPerson,
    amountPaise,
    paymentMethod,
    note: note || "Personal loan",
  };
}

export function parseRepaidCommand(rawBody: string): ParsedRepaidInput | null {
  const tokens = rawBody.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;

  // 1. Direct ID syntax: /repaid IOU-XXXXXXXX [amount|all]
  if (IOU_ID_RX.test(tokens[0])) {
    const iouId = tokens[0].toUpperCase();
    if (tokens.length === 1 || tokens[1].toLowerCase() === "all") {
      return { iouId, fullClear: true };
    }
    const amt = tryParseAmountToken(tokens[1]);
    if (amt <= 0) return null;
    return { iouId, amountPaise: amt, fullClear: false };
  }

  if (tokens.length < 2) return null;

  // 2. Person syntax: /repaid Jo 500 | /repaid 500 Jo | /repaid Jo all
  if (tokens[1].toLowerCase() === "all") {
    const person = tokens[0].replace(/[,:;]+$/, "");
    return person ? { personQuery: person, fullClear: true } : null;
  }

  const firstAmt = tryParseAmountToken(tokens[0]);
  const secondAmt = tryParseAmountToken(tokens[1]);

  if (secondAmt > 0) {
    const person = tokens[0].replace(/[,:;]+$/, "");
    return person ? { personQuery: person, amountPaise: secondAmt, fullClear: false } : null;
  }
  if (firstAmt > 0) {
    const person = tokens[1].replace(/[,:;]+$/, "");
    return person ? { personQuery: person, amountPaise: firstAmt, fullClear: false } : null;
  }

  return null;
}
