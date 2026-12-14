export const MAX_AMOUNT_PAISE = 10_000_000_000; // ₹10,00,00,000.00 safety cap

const INR_FMT = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const sign = safe < 0 ? "-" : "";
  return `${sign}₹${INR_FMT.format(Math.abs(safe) / 100)}`;
}

export function parseRupeesToPaise(raw: string): number {
  const cleaned = raw
    .trim()
    .replace(/^(?:₹|rs\.?|inr)\s*/i, "")
    .replace(/\s*(?:₹|rs\.?|inr|\/-)$/i, "")
    .trim();

  if (!cleaned) return 0;

  // Shorthand like 1.5k, 2k, 0.25k
  const kMatch = cleaned.match(/^(\d+(?:\.\d{1,2})?)k$/i);
  if (kMatch) {
    const paise = Math.round(Number.parseFloat(kMatch[1]) * 100_000);
    return Number.isSafeInteger(paise) && paise > 0 && paise <= MAX_AMOUNT_PAISE ? paise : 0;
  }

  // Strict plain digits OR valid Indian (1,50,000) / Western (150,000) comma grouping
  const validGrouped = /^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/;
  if (!validGrouped.test(cleaned)) return 0;

  const [wholeStr, fracStr = ""] = cleaned.replace(/,/g, "").split(".");
  const paise =
    Number.parseInt(wholeStr, 10) * 100 + Number.parseInt(fracStr.padEnd(2, "0"), 10);
  return Number.isSafeInteger(paise) && paise > 0 && paise <= MAX_AMOUNT_PAISE ? paise : 0;
}

export function parseManualReminderText(raw: string): { title: string; amountPaise: number } {
  const body = raw.trim();
  if (!body) return { title: "Pending Action", amountPaise: 0 };

  const match = body.match(
    /(?:^|\s)((?:₹|rs\.?|inr)\s*\d+(?:,\d+)*(?:\.\d{1,2})?k?(?:\/-)?|\d+(?:,\d+)*(?:\.\d{1,2})?k?(?:\/-)?)(?=\s|$)/i
  );
  let amountPaise = 0;
  let stripped = body;
  if (match && match[1]) {
    const candidate = parseRupeesToPaise(match[1]);
    if (candidate > 0) {
      amountPaise = candidate;
      const idx = match.index ?? 0;
      const prefix = body.slice(0, idx);
      const suffix = body.slice(idx + match[0].length);
      stripped = `${prefix} ${suffix}`.replace(/\s+/g, " ").trim();
    }
  }
  return {
    title: stripped || "Pending Action",
    amountPaise,
  };
}

export function displayHandle(username: string | null | undefined, firstName: string): string {
  return username && username.trim().length > 0 ? `@${username.trim()}` : firstName.trim() || "User";
}
