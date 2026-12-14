// Deterministic Parser for Personal Balance Commands (/addbal and /pocket ±delta)
// Integer-paise accurate, ReDoS-safe, supports natural ordering and payment methods.

import { PaymentMethod } from "../types/domain";
import { parseRupeesToPaise } from "./money";

export interface ParsedAddBalanceInput {
  amountPaise: number;
  paymentMethod: PaymentMethod;
  note: string;
}

export interface ParsedPocketArg {
  mode: "SET" | "ADD" | "SUB";
  amountPaise: number;
}

const AMOUNT_TOKEN_RX = /^[+]?(?:₹|rs\.?|inr)?(\d[\d,]*(?:\.\d{1,2})?k?)(?:\/-)?$/i;
const SIGNED_POCKET_RX = /^([+-])?(?:₹|rs\.?|inr)?(\d[\d,]*(?:\.\d{1,2})?k?)(?:\/-)?$/i;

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

export function parseAddBalanceCommand(
  rawBody: string,
  defaultNote = "Balance Top-up"
): ParsedAddBalanceInput | null {
  const tokens = rawBody.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;

  let paymentMethod: PaymentMethod = "UPI";
  const remaining: string[] = [];

  for (const tok of tokens) {
    const method = extractMethodToken(tok);
    if (method) {
      paymentMethod = method;
      continue;
    }
    remaining.push(tok);
  }

  if (remaining.length === 0) return null;

  let amountIdx = -1;
  let amountPaise = 0;

  for (let i = 0; i < remaining.length; i++) {
    const amt = tryParseAmountToken(remaining[i]);
    if (amt > 0) {
      amountIdx = i;
      amountPaise = amt;
      break;
    }
  }

  if (amountIdx === -1 || amountPaise <= 0) return null;

  const note = remaining
    .filter((_, i) => i !== amountIdx)
    .join(" ")
    .replace(/^(?:for|from|on|-|—)\s+/i, "")
    .trim();

  return {
    amountPaise,
    paymentMethod,
    note: note || defaultNote,
  };
}

export function parsePocketArg(rawArg: string): ParsedPocketArg | null {
  const cleaned = rawArg.trim().split(/\s+/)[0] ?? "";
  if (!cleaned) return null;

  const match = cleaned.match(SIGNED_POCKET_RX);
  if (!match) return null;

  const sign = match[1];
  const amountPaise = parseRupeesToPaise(match[2]);
  if (amountPaise <= 0) return null;

  if (sign === "+") return { mode: "ADD", amountPaise };
  if (sign === "-") return { mode: "SUB", amountPaise };
  return { mode: "SET", amountPaise };
}
