// Module-level singleton Intl formatters (prevents 0.3-0.5ms V8 constructor overhead per call)
import { ReminderCadenceHours } from "../types/domain";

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

// Thick solid-block progress bar (e.g. ██████░░░░) — crisp in cards & Telegram Pinned Message bars
export function progressBar(ratio: number, width = 10): string {
  const w = Math.max(4, Math.trunc(width));
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const filled = Math.round(clamped * w);
  return `${"█".repeat(filled)}${"░".repeat(w - filled)}`;
}

// Ultra-compact INR formatter for Telegram Pinned Message HUD lines (e.g. ₹0, ₹450, ₹1.5k, ₹39k, ₹1.2L)
export function formatINRCompact(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const rupees = Math.abs(paise) / 100;
  if (rupees >= 100_000) {
    const lakhs = rupees / 100_000;
    const str = lakhs >= 10 ? lakhs.toFixed(0) : lakhs.toFixed(1).replace(/\.0$/, "");
    return `${sign}₹${str}L`;
  }
  if (rupees >= 1_000) {
    const k = rupees / 1_000;
    const str = k >= 10 ? k.toFixed(0) : k.toFixed(1).replace(/\.0$/, "");
    return `${sign}₹${str}k`;
  }
  return `${sign}₹${Math.round(rupees)}`;
}

export function formatCadenceLabel(hours: ReminderCadenceHours | number): string {
  switch (hours) {
    case 0:
      return "Off";
    case 24:
      return "Daily";
    case 72:
      return "Every 3 Days";
    case 168:
      return "Weekly";
    default:
      return `Every ${hours}h`;
  }
}

export function truncateLabel(input: string, maxLen: number): string {
  const clean = input.replace(/\s+/g, " ").trim();
  if (maxLen <= 1) return clean.slice(0, Math.max(0, maxLen));
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

export function swissDivider(width = SWISS_TABLE_WIDTH): string {
  return "─".repeat(Math.max(4, Math.min(width, 24)));
}

// Formats clean native key-value ledger lines with bold values and zero <pre> copy-header boxes.
export function swissTable(rows: SwissTableRow[], _width = SWISS_TABLE_WIDTH): string {
  const lines: string[] = [];
  for (const row of rows) {
    if (row === "---") {
      if (lines.length > 0 && lines[lines.length - 1] !== "") {
        lines.push("");
      }
      continue;
    }
    const lbl = escapeHTML(row.label.trim());
    const val = escapeHTML(row.value.trim());
    lines.push(`${lbl}: <b>${val}</b>`);
  }
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines.join("\n");
}

// Formats category spend share + amount as crisp native mobile lines (zero <pre> copy boxes).
export function swissCategoryTable(
  rows: { category: string; pct: number; amount: string }[],
  _width = SWISS_TABLE_WIDTH
): string {
  return rows
    .map(
      (r) =>
        `• ${escapeHTML(r.category)} — <b>${escapeHTML(r.amount.trim())}</b> <i>(${r.pct}%)</i>`
    )
    .join("\n");
}

export function formatISTNow(nowMs = Date.now()): string {
  return `${IST_FULL_FMT.format(new Date(nowMs))} IST`;
}

export function formatISTTimeOnly(nowMs = Date.now()): string {
  return `${IST_TIME_FMT.format(new Date(nowMs))} IST`;
}

// Official Telegram Bot API <tg-time> HTML entity (format="r" renders live auto-updating relative time,
// while the inner IST time provides an automatic fallback on older Telegram clients).
export function formatTelegramUpdatedTime(nowMs = Date.now()): string {
  const unixSec = Math.max(0, Math.floor(nowMs / 1000));
  return `<tg-time unix="${unixSec}" format="r">${escapeHTML(formatISTTimeOnly(nowMs))}</tg-time>`;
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
    : /^\d{4}-\d{2}-\d{2}$/.test(sqliteTimestamp.trim())
      ? `${sqliteTimestamp.trim()}T00:00:00Z`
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
