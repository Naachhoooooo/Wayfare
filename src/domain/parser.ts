// Deterministic Span-Sliced Expense Syntax Engine
// Zero LLM latency, <0.2ms CPU, ReDoS-safe, exact paise extraction.

import { inferCategory } from "../config/categories";
import { ParsedExpense, PaymentMethod, PaymentSource } from "../types/domain";
import { istDateString } from "../ui/html";
import { parseRupeesToPaise } from "./money";

const MAX_INPUT_LEN = 512;

export function parseExpenseString(
  raw: string,
  options: { strictChatFilter?: boolean; nowMs?: number } = {}
): ParsedExpense {
  const text = raw.trim().slice(0, MAX_INPUT_LEN);
  const strict = options.strictChatFilter ?? false;

  // 1. Event Hashtag (#Goa2026)
  const allTags = [...text.matchAll(/#([a-zA-Z0-9_-]+)/g)].map((m) => m[1]);
  const eventTagRaw = allTags[0];
  const tag = eventTagRaw ? `#${eventTagRaw}` : undefined;

  // 2. Payer override: "by:jo" or "@jo paid"
  let payerAlias: string | undefined;
  let working = text;

  const byMatch = working.match(/\bby:([a-zA-Z0-9_]+)\b/i);
  if (byMatch && byMatch.index !== undefined) {
    payerAlias = byMatch[1].toLowerCase();
    working = working.slice(0, byMatch.index) + " " + working.slice(byMatch.index + byMatch[0].length);
  } else {
    const paidMatch = working.match(/@([a-zA-Z0-9_]+)\s+paid\b/i);
    if (paidMatch && paidMatch.index !== undefined) {
      payerAlias = paidMatch[1].toLowerCase();
      working = working.slice(0, paidMatch.index) + " " + working.slice(paidMatch.index + paidMatch[0].length);
    }
  }

  // 3. Partial split @mentions & exclusive "only:@jo @viz"
  const excludePayer = /\bonly:@/i.test(working);
  working = working.replace(/\bonly:(?=@)/gi, " ");
  const targetAliases = [
    ...new Set([...working.matchAll(/@([a-zA-Z0-9_]+)/g)].map((m) => m[1].toLowerCase())),
  ];

  // 4. Event Pool source & payment method (default UPI)
  const poolRegex = /\b(?:from\s+)?pool\b/i;
  const paymentSource: PaymentSource = poolRegex.test(working) ? "KITTY" : "PERSONAL";

  let paymentMethod: PaymentMethod = "UPI";
  if (/\bcash\b/i.test(working)) paymentMethod = "CASH";
  else if (/\bcard\b/i.test(working)) paymentMethod = "CARD";
  else if (/\b(?:upi|gpay|phonepe|paytm)\b/i.test(working)) paymentMethod = "UPI";

  // 5. Relative date ("yesterday" / "yday") & already-paid flag ("already paid" / "prior" / "prepaid")
  const dateOffsetDays = /\b(?:yesterday|yday)\b/i.test(working) ? -1 : 0;
  const expenseDate = istDateString(dateOffsetDays, options.nowMs);
  const alreadyPaid = /\b(?:already\s+paid|paid\s+already|prepaid|prior)\b/i.test(working);

  // 6. Scrub metadata tokens before extracting amount
  const scrubbed = working
    .replace(/#[a-zA-Z0-9_-]+/g, " ")
    .replace(/@[a-zA-Z0-9_]+/g, " ")
    .replace(/\b(?:from\s+)?pool\b/gi, " ")
    .replace(/\b(?:cash|card|upi|gpay|phonepe|paytm)\b/gi, " ")
    .replace(/\b(?:yesterday|yday|today)\b/gi, " ")
    .replace(/\b(?:already\s+paid|paid\s+already|prepaid|prior)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Reject obvious OTPs
  if (/\b(?:otp|code|pin)\b/i.test(scrubbed) && /\b\d{6}\b/.test(scrubbed)) {
    return emptyParse(text, tag, targetAliases, excludePayer, payerAlias, paymentSource, paymentMethod, expenseDate, false);
  }

  // Priority 1: Explicit currency prefix/suffix ("₹450", "1.5k rs", "500/-", "rs 240")
  const explicitRx =
    /(?:(?:₹|rs\.?|inr)\s*(\d[\d,]*(?:\.\d{1,2})?k?)|(\d[\d,]*(?:\.\d{1,2})?k?)\s*(?:₹|rs\.?|inr|\/-)(?=\s|$))/i;
  const explicitMatch = scrubbed.match(explicitRx);

  let rawAmount = "";
  let matchStart = -1;
  let matchEnd = -1;
  let hasExplicitCurrency = false;

  if (explicitMatch && explicitMatch.index !== undefined) {
    rawAmount = explicitMatch[1] ?? explicitMatch[2];
    matchStart = explicitMatch.index;
    matchEnd = explicitMatch.index + explicitMatch[0].length;
    hasExplicitCurrency = true;
  } else {
    // Reject time-only trailing numbers ("call me at 5", "meet around 10")
    const endsWithTimePrep = /\b(?:at|around|by|in)\s+\d{1,2}(?::\d{2})?(?:\s*(?:am|pm))?$/i.test(scrubbed);
    const lead = scrubbed.match(/^(\d[\d,]*(?:\.\d{1,2})?k?)(?:\s+|$)/i);
    const trail = endsWithTimePrep ? null : scrubbed.match(/(?:^|\s)(\d[\d,]*(?:\.\d{1,2})?k?)$/i);

    const allowTrail =
      Boolean(trail) && (!strict || (scrubbed.split(/\s+/).length <= 6 && !text.includes("?")));

    // Quantity-first Indian phrasing: "2 shawarma 240" -> leading <=20 int + trailing number => pick trailing
    const leadIsQty =
      Boolean(lead) &&
      /^\d{1,2}$/.test(lead![1]) &&
      Number.parseInt(lead![1], 10) <= 20 &&
      Boolean(trail) &&
      trail!.index !== 0;

    // Date-first phrasing: "20 nov 500 cab" or "20 nov cab 500" -> skip leading day + month prefix
    const datePrefixMatch = scrubbed.match(
      /^(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*)(?:\s+|$)/i
    );
    const leadIsDateDay = Boolean(datePrefixMatch);

    if (leadIsDateDay && datePrefixMatch) {
      const afterDateOffset = datePrefixMatch[0].length;
      const afterDate = scrubbed.slice(afterDateOffset);
      const afterLead = afterDate.match(/^(\d[\d,]*(?:\.\d{1,2})?k?)(?:\s+|$)/i);
      if (afterLead && afterLead.index !== undefined) {
        rawAmount = afterLead[1];
        matchStart = afterDateOffset + afterLead.index;
        matchEnd = matchStart + afterLead[1].length;
      } else if (allowTrail && trail && trail.index !== undefined && trail.index >= afterDateOffset - 1) {
        rawAmount = trail[1];
        matchStart = trail.index;
        matchEnd = trail.index + trail[0].length;
      }
    } else if (leadIsQty && allowTrail && trail && trail.index !== undefined) {
      rawAmount = trail[1];
      matchStart = trail.index;
      matchEnd = trail.index + trail[0].length;
    } else if (lead && lead.index !== undefined) {
      rawAmount = lead[1];
      matchStart = lead.index;
      matchEnd = lead.index + lead[0].length;
    } else if (allowTrail && trail && trail.index !== undefined) {
      rawAmount = trail[1];
      matchStart = trail.index;
      matchEnd = trail.index + trail[0].length;
    }
  }

  if (!rawAmount) {
    return emptyParse(
      text, tag, targetAliases, excludePayer, payerAlias, paymentSource, paymentMethod, expenseDate,
      !strict && /\d/.test(scrubbed) && !/\b\d{10,}\b/.test(scrubbed)
    );
  }

  // Reject unformatted 10+ digit phone / UTR numbers unless explicit currency symbol was used
  if (!hasExplicitCurrency && /^\d{10,}$/.test(rawAmount)) {
    return emptyParse(text, tag, targetAliases, excludePayer, payerAlias, paymentSource, paymentMethod, expenseDate, false);
  }

  const amountPaise = parseRupeesToPaise(rawAmount);
  if (amountPaise <= 0) {
    return emptyParse(
      text, tag, targetAliases, excludePayer, payerAlias, paymentSource, paymentMethod, expenseDate,
      hasExplicitCurrency || !strict
    );
  }

  // Exact span slice from `scrubbed` — never corrupts repeated substrings like "200ml water 200"
  const cleaned = (scrubbed.slice(0, matchStart) + " " + scrubbed.slice(matchEnd))
    .replace(/\s+/g, " ")
    .trim() || "General Expense";

  return {
    amountPaise,
    description: cleaned,
    category: inferCategory(cleaned),
    tag,
    payerAlias,
    targetAliases,
    excludePayer,
    paymentSource,
    paymentMethod,
    alreadyPaid,
    expenseDate,
    isExpenseCandidate: true,
    isAmbiguous: false,
  };
}

// Matches a standalone monetary amount with no purpose text (e.g., "450", "₹450", "rs 1.5k", "500/-", "1,200.50").
// Used to launch Step 2 (Purpose) of the guided transaction wizard while keeping instant one-liners untouched.
export function parseBareAmountOnly(raw: string): number | null {
  const text = raw.trim();
  if (!text || text.length > 32) return null;
  if (text.startsWith("/") || text.includes("#") || text.includes("@")) return null;

  const prefixMatch = text.match(/^(?:₹|rs\.?|inr)\s*(\d[\d,]*(?:\.\d{1,2})?k?)$/i);
  if (prefixMatch) {
    const paise = parseRupeesToPaise(prefixMatch[1]);
    return paise > 0 ? paise : null;
  }

  const suffixMatch = text.match(/^(\d[\d,]*(?:\.\d{1,2})?k?)\s*(?:₹|rs\.?|inr|\/-)$/i);
  if (suffixMatch) {
    const paise = parseRupeesToPaise(suffixMatch[1]);
    return paise > 0 ? paise : null;
  }

  const plainMatch = text.match(/^(\d[\d,]*(?:\.\d{1,2})?k?)$/i);
  if (plainMatch) {
    // Reject 10+ digit phone / UTR numbers when no currency symbol was given
    if (/^\d{10,}$/.test(plainMatch[1])) return null;
    const paise = parseRupeesToPaise(plainMatch[1]);
    return paise > 0 ? paise : null;
  }

  return null;
}

function emptyParse(
  description: string,
  tag: string | undefined,
  targetAliases: string[],
  excludePayer: boolean,
  payerAlias: string | undefined,
  paymentSource: PaymentSource,
  paymentMethod: PaymentMethod,
  expenseDate: string,
  isExpenseCandidate: boolean
): ParsedExpense {
  return {
    amountPaise: 0,
    description,
    category: "General",
    tag,
    payerAlias,
    targetAliases,
    excludePayer,
    paymentSource,
    paymentMethod,
    alreadyPaid: false,
    expenseDate,
    isExpenseCandidate,
    isAmbiguous: true,
  };
}
