// Running Casebook Ledger Parser (Single-Line & Multi-Line Paste Import)
// Parses dated expenses ("4,500 Clerk Fee on 19 Oct 2025"), cleared items ("Clear 25,000 Clerk Fee"),
// funding deposits ("50,000 Deposited by Mom on 11 Nov 2026"), and zero-amount milestone notes
// ("16 Sept 2025 Kochi Train") with zero external dependencies.

import { inferCategory } from "../config/categories";
import {
  Category,
  LedgerEntryKind,
  LedgerEntryStatus,
  PaymentMethod,
} from "../types/domain";
import { istDateString } from "../ui/html";
import { parseRupeesToPaise } from "./money";

export interface ParsedLedgerItem {
  kind: LedgerEntryKind;
  status: LedgerEntryStatus;
  amountPaise: number;
  description: string;
  entryDate: string; // YYYY-MM-DD
  hasExplicitDate: boolean;
  paymentMethod: PaymentMethod;
  category: Category;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const MONTH_RE_PART =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function normalizeYear(rawYear: string | undefined, fallbackYear: number): number | null {
  if (!rawYear) return fallbackYear;
  const n = Number.parseInt(rawYear, 10);
  if (!Number.isInteger(n)) return null;
  if (rawYear.length === 2) return 2000 + n;
  if (n >= 1990 && n <= 2100) return n;
  return null;
}

function formatValidIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function cleanRemainder(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/^[\s,.:;\-–—]+|[\s,.:;\-–—]+$/g, "")
    .replace(/\b(?:on|dated|dt\.?)$/i, "")
    .replace(/^[\s,.:;\-–—]+|[\s,.:;\-–—]+$/g, "")
    .trim();
}

export function parseExplicitDateFromText(
  raw: string,
  fallbackDate?: string
): { date: string; stripped: string } | null {
  const baseDate = fallbackDate || istDateString(0);
  const fallbackYear = Number.parseInt(baseDate.slice(0, 4), 10) || 2026;

  // 1. ISO date: [on] YYYY-MM-DD
  const isoRe = /(?:^|\s)(?:on\s+)?(\d{4})-(\d{2})-(\d{2})(?=\s|$|[,.;)])/i;
  const isoMatch = raw.match(isoRe);
  if (isoMatch) {
    const iso = formatValidIsoDate(
      Number.parseInt(isoMatch[1], 10),
      Number.parseInt(isoMatch[2], 10),
      Number.parseInt(isoMatch[3], 10)
    );
    if (iso) {
      const idx = isoMatch.index ?? 0;
      const stripped = cleanRemainder(raw.slice(0, idx) + " " + raw.slice(idx + isoMatch[0].length));
      return { date: iso, stripped };
    }
  }

  // 2. Day Month [Year]: "16 Sept 2025", "on 19 Oct 2025", "23rd Oct 26"
  const dmyWordRe = new RegExp(
    `(?:^|\\s)(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?[\\s./-]+(${MONTH_RE_PART})(?:[\\s,./-]+(\\d{2,4}))?(?=\\s|$|[,.;)])`,
    "i"
  );
  const dmyMatch = raw.match(dmyWordRe);
  if (dmyMatch) {
    const day = Number.parseInt(dmyMatch[1], 10);
    const month = MONTH_MAP[dmyMatch[2].toLowerCase()];
    const year = normalizeYear(dmyMatch[3], fallbackYear);
    if (month && year) {
      const iso = formatValidIsoDate(year, month, day);
      if (iso) {
        const idx = dmyMatch.index ?? 0;
        const stripped = cleanRemainder(
          raw.slice(0, idx) + " " + raw.slice(idx + dmyMatch[0].length)
        );
        return { date: iso, stripped };
      }
    }
  }

  // 3. Month Day [Year]: "Oct 19 2025", "on Sept 16, 2025"
  const mdyWordRe = new RegExp(
    `(?:^|\\s)(?:on\\s+)?(${MONTH_RE_PART})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:[\\s,]+(\\d{2,4}))?(?=\\s|$|[,.;)])`,
    "i"
  );
  const mdyMatch = raw.match(mdyWordRe);
  if (mdyMatch) {
    const month = MONTH_MAP[mdyMatch[1].toLowerCase()];
    const day = Number.parseInt(mdyMatch[2], 10);
    const year = normalizeYear(mdyMatch[3], fallbackYear);
    if (month && year) {
      const iso = formatValidIsoDate(year, month, day);
      if (iso) {
        const idx = mdyMatch.index ?? 0;
        const stripped = cleanRemainder(
          raw.slice(0, idx) + " " + raw.slice(idx + mdyMatch[0].length)
        );
        return { date: iso, stripped };
      }
    }
  }

  // 4. Numeric DD/MM/YYYY or DD-MM-YYYY
  const dmyNumRe = /(?:^|\s)(?:on\s+)?(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?=\s|$|[,.;)])/i;
  const numMatch = raw.match(dmyNumRe);
  if (numMatch) {
    const day = Number.parseInt(numMatch[1], 10);
    const month = Number.parseInt(numMatch[2], 10);
    const year = normalizeYear(numMatch[3], fallbackYear);
    if (year) {
      const iso = formatValidIsoDate(year, month, day);
      if (iso) {
        const idx = numMatch.index ?? 0;
        const stripped = cleanRemainder(
          raw.slice(0, idx) + " " + raw.slice(idx + numMatch[0].length)
        );
        return { date: iso, stripped };
      }
    }
  }

  return null;
}

function extractPaymentMethod(text: string): { method: PaymentMethod; stripped: string } {
  let method: PaymentMethod = "UPI";
  let out = text;

  const cashRe = /(?:^|\s)cash(?=\s|$)/i;
  const cardRe = /(?:^|\s)(?:card|credit\s+card|debit\s+card|cc)(?=\s|$)/i;
  const upiRe = /(?:^|\s)(?:upi|gpay|phonepe|paytm)(?=\s|$)/i;

  if (cashRe.test(out)) {
    method = "CASH";
    out = out.replace(cashRe, " ");
  } else if (cardRe.test(out)) {
    method = "CARD";
    out = out.replace(cardRe, " ");
  } else if (upiRe.test(out)) {
    method = "UPI";
    out = out.replace(upiRe, " ");
  }

  return { method, stripped: cleanRemainder(out) };
}

const DEPOSIT_KEYWORD_RE =
  /\b(?:deposited|deposit|received|credited|funded|credit|top[\s-]?up|added\s+by)\b/i;

export function parseLedgerLine(
  rawLine: string,
  options?: {
    defaultKind?: LedgerEntryKind;
    defaultDate?: string;
    ignoreUndatedHeader?: boolean;
  }
): ParsedLedgerItem | null {
  const defaultDate = options?.defaultDate || istDateString(0);
  // Strip common bullet / list prefixes while preserving leading "+" for deposits
  let working = rawLine
    .trim()
    .replace(/^(?:[•●▪︎◦*]|\d+[.)])\s+/, "")
    .replace(/^-\s+/, "")
    .trim();

  if (!working) return null;

  // Detect explicit Cleared prefix ("Clear 25,000 Clerk Fee", "Cleared 4500 ...", "[x] ...", "✓ ...")
  let isCleared = false;
  const clearedPrefixRe = /^(?:clear(?:ed)?|paid|settled|\[x\]|✓|✔|✅)\s*[:\-–—]?\s+/i;
  if (clearedPrefixRe.test(working)) {
    isCleared = true;
    working = working.replace(clearedPrefixRe, "").trim();
  }

  // Extract explicit date BEFORE amount so day/year numbers never collide with rupee values
  const dateHit = parseExplicitDateFromText(working, defaultDate);
  const entryDate = dateHit ? dateHit.date : defaultDate;
  const hasExplicitDate = Boolean(dateHit);
  working = dateHit ? dateHit.stripped : working;

  // Detect deposit signal (+amount prefix, deposit keyword, or forced DEPOSIT mode)
  const hasPlusPrefix = /^\+\s*(?:₹|rs\.?|inr)?\s*\d/i.test(working);
  const hasDepositKeyword = DEPOSIT_KEYWORD_RE.test(working);
  const isDeposit =
    options?.defaultKind === "DEPOSIT" || hasPlusPrefix || hasDepositKeyword;

  // Extract payment method token (default UPI)
  const methodHit = extractPaymentMethod(working);
  const paymentMethod = methodHit.method;
  working = methodHit.stripped;

  // Extract first whole-word rupee amount
  const amtRe =
    /(?:^|\s)([+]?\s*(?:₹|rs\.?|inr)\s*\d+(?:,\d+)*(?:\.\d{1,2})?k?(?:\/-)?|[+]?\d+(?:,\d+)*(?:\.\d{1,2})?k?(?:\/-)?)(?=\s|$)/i;
  const amtMatch = working.match(amtRe);

  let amountPaise = 0;
  let description = working;
  if (amtMatch && amtMatch[1]) {
    const cleanedAmt = amtMatch[1].replace(/^\+\s*/, "");
    const candidate = parseRupeesToPaise(cleanedAmt);
    if (candidate > 0) {
      amountPaise = candidate;
      const idx = amtMatch.index ?? 0;
      description = cleanRemainder(
        working.slice(0, idx) + " " + working.slice(idx + amtMatch[0].length)
      );
    }
  }

  if (amountPaise > 0) {
    if (isDeposit) {
      return {
        kind: "DEPOSIT",
        status: "DEPOSIT",
        amountPaise,
        description: description || "Ledger Deposit",
        entryDate,
        hasExplicitDate,
        paymentMethod,
        category: "General",
      };
    }

    const finalDesc = description || "Ledger Expense";
    return {
      kind: "EXPENSE",
      status: isCleared ? "CLEARED" : "PENDING",
      amountPaise,
      description: finalDesc,
      entryDate,
      hasExplicitDate,
      paymentMethod,
      category: inferCategory(finalDesc),
    };
  }

  // Zero-amount line: valid NOTE if it has an explicit date ("16 Sept 2025 Kochi Train")
  // or if user explicitly entered Note mode without ignoreUndatedHeader.
  if (options?.defaultKind === "DEPOSIT") {
    return null;
  }
  if (!hasExplicitDate && options?.ignoreUndatedHeader) {
    return null;
  }
  if (!hasExplicitDate && options?.defaultKind === "EXPENSE") {
    return null;
  }

  const noteDesc = description || rawLine.trim();
  if (!noteDesc) return null;

  return {
    kind: "NOTE",
    status: "NOTE",
    amountPaise: 0,
    description: noteDesc,
    entryDate,
    hasExplicitDate,
    paymentMethod: "UPI",
    category: "General",
  };
}

export function parseLedgerMultiline(
  rawText: string,
  options?: {
    defaultKind?: LedgerEntryKind;
    defaultDate?: string;
  }
): {
  items: ParsedLedgerItem[];
  skippedLines: string[];
} {
  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const isMultiLine = rawLines.length > 1;
  const items: ParsedLedgerItem[] = [];
  const skippedLines: string[] = [];

  for (const line of rawLines) {
    const parsed = parseLedgerLine(line, {
      defaultKind: isMultiLine ? undefined : options?.defaultKind,
      defaultDate: options?.defaultDate,
      ignoreUndatedHeader: isMultiLine,
    });
    if (parsed) {
      items.push(parsed);
    } else {
      skippedLines.push(line);
    }
  }

  return { items, skippedLines };
}
