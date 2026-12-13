// Module-level singleton Intl formatters (prevents 0.3-0.5ms V8 constructor overhead per call)
const IST_FULL_FMT = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const IST_TIME_FMT = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const IST_DATE_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const IST_DISPLAY_DATE_FMT = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const SHORT_MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function escapeHTML(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export const SWISS_TABLE_WIDTH = 30;

export type SwissTableRow = { label: string; value: string } | "---";

export function progressBar(ratio: number, width = 10): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const filled = Math.round(clamped * width);
  return "━".repeat(filled) + "─".repeat(width - filled);
}

export function truncateLabel(input: string, maxLen: number): string {
  const clean = input.replace(/\s+/g, " ").trim();
  if (maxLen <= 1) return clean.slice(0, Math.max(0, maxLen));
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

export function swissDivider(width = SWISS_TABLE_WIDTH): string {
  return "─".repeat(Math.max(4, width));
}

// Formats a mobile-safe right-aligned tabular ledger inside a Telegram <pre> block.
// Every rendered line stays <= width characters (default 30) to prevent mobile wrapping.
export function swissTable(rows: SwissTableRow[], width = SWISS_TABLE_WIDTH): string {
  const w = Math.max(16, width);
  const lines = rows.map((row) => {
    if (row === "---") return swissDivider(w);
    const val = row.value.trim();
    const minGap = 2;
    const maxLabel = Math.max(4, w - val.length - minGap);
    const lbl = truncateLabel(row.label, maxLabel);
    const gap = Math.max(1, w - lbl.length - val.length);
    return `${escapeHTML(lbl)}${" ".repeat(gap)}${escapeHTML(val)}`;
  });
  return `<pre>${lines.join("\n")}</pre>`;
}

// Formats category spend share + amount in a strict 3-column mobile-safe <pre> grid:
// Category (left) · Share % (middle-right) · INR Amount (flush-right)
export function swissCategoryTable(
  rows: { category: string; pct: number; amount: string }[],
  width = SWISS_TABLE_WIDTH
): string {
  const w = Math.max(20, width);
  const lines = rows.map((r) => {
    const pctStr = `${r.pct}%`.padStart(4, " ");
    const rightCol = `${pctStr}  ${r.amount.trim()}`;
    const maxCat = Math.max(4, w - rightCol.length - 2);
    const cat = truncateLabel(r.category, maxCat);
    const gap = Math.max(1, w - cat.length - rightCol.length);
    return `${escapeHTML(cat)}${" ".repeat(gap)}${escapeHTML(rightCol)}`;
  });
  return `<pre>${lines.join("\n")}</pre>`;
}

export function formatISTNow(nowMs = Date.now()): string {
  return `${IST_FULL_FMT.format(new Date(nowMs))} IST`;
}

export function formatISTTimeOnly(nowMs = Date.now()): string {
  return `${IST_TIME_FMT.format(new Date(nowMs))} IST`;
}

export function istDateString(offsetDays = 0, nowMs = Date.now()): string {
  return IST_DATE_FMT.format(new Date(nowMs + offsetDays * 86_400_000));
}

export function istYearMonth(nowMs = Date.now()): string {
  return istDateString(0, nowMs).slice(0, 7); // 'YYYY-MM'
}

export function previousYearMonth(ym: string): string {
  const [yStr, mStr] = ym.split("-");
  let y = Number.parseInt(yStr, 10);
  let m = Number.parseInt(mStr, 10) - 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, "0")}`;
}

export function formatYearMonthLong(ym: string): string {
  const [yStr, mStr] = ym.split("-");
  const mIdx = Number.parseInt(mStr, 10) - 1;
  return `${MONTH_NAMES[mIdx] ?? mStr} ${yStr}`;
}

export function formatYearMonthShort(ym: string): string {
  const [yStr, mStr] = ym.split("-");
  const mIdx = Number.parseInt(mStr, 10) - 1;
  return `${SHORT_MONTH_NAMES[mIdx] ?? mStr} ${yStr}`;
}

export function formatDisplayDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map((n) => Number.parseInt(n, 10));
  if (!y || !m || !d) return ymd;
  return `${String(d).padStart(2, "0")} ${SHORT_MONTH_NAMES[m - 1] ?? m} ${y}`;
}

export function daysRemainingInMonthIST(nowMs = Date.now()): number {
  const today = istDateString(0, nowMs); // YYYY-MM-DD
  const [y, m, d] = today.split("-").map((n) => Number.parseInt(n, 10));
  const totalDays = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Math.max(1, totalDays - d + 1);
}

export function daysSince(sqliteTimestamp: string, nowMs = Date.now()): number {
  const iso = sqliteTimestamp.includes("T")
    ? sqliteTimestamp
    : `${sqliteTimestamp.replace(" ", "T")}Z`;
  const ms = nowMs - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.floor(ms / 86_400_000);
}

export function buildMessageLink(chatId: string | number, messageId: number): string | null {
  const raw = String(chatId);
  if (!raw.startsWith("-100")) return null;
  const internalId = raw.slice(4);
  return `https://t.me/c/${internalId}/${messageId}`;
}

export function formatISTDateLabel(nowMs = Date.now()): string {
  return IST_DISPLAY_DATE_FMT.format(new Date(nowMs));
}
