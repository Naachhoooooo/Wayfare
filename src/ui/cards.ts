// Wayfare v3.3 Telegram HTML Card Catalog
// Data & Ledger Layer stays strictly tone-free; Voice Layer applies only to conversational subtitles.

import { displayHandle, formatINR } from "../domain/money";
import {
  EventMirrorRecord,
  EventStats,
  KittyMethod,
  MirrorMode,
  ParticipantNet,
  ParticipantRecord,
  PaymentMethod,
  PaymentSource,
  PoolSummary,
  SettlementRecord,
  Tone,
  UnmappedGroupMember,
} from "../types/domain";
import {
  daysSince,
  escapeHTML,
  formatDisplayDate,
  formatISTNow,
  formatISTTimeOnly,
  formatYearMonthLong,
  formatYearMonthShort,
  progressBar,
} from "./html";
import { voiceLine } from "./tones";

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function sharePercent(partPaise: number, totalPaise: number): number {
  if (totalPaise <= 0 || partPaise <= 0) return 0;
  return Math.round((partPaise / totalPaise) * 100);
}

// ==========================================
// Group 1: Onboarding & Setup
// ==========================================
export function renderStartCard(configured: boolean): string {
  if (configured) {
    return [
      `<b>Wayfare</b>`,
      `Your personal expense ledger &amp; event accountant is active.`,
      ``,
      `• Drop daily spends in <b>Personal</b> (or right here in DM).`,
      `• Create any <code>#Topic</code> in your Supergroup to track an event.`,
      `• Run <code>/help</code> for the full command reference.`,
    ].join("\n");
  }

  return [
    `<b>Wayfare</b>`,
    `Personal expense ledger &amp; event accountant.`,
    ``,
    `<b>Quick Setup</b>`,
    `1. Create a private Supergroup and enable <b>Topics</b> in Group Settings.`,
    `2. Add this bot as Admin with <b>Manage Topics</b>, <b>Delete Messages</b>, and <b>Pin Messages</b>.`,
    `3. Run <code>/config</code> inside that group (or send <code>/config -100xxxxxxxxxx</code> here).`,
    ``,
    `<i>Your workspace is strictly locked to your Event Manager account.</i>`,
  ].join("\n");
}

export function renderConfigFailedCard(
  chatTitle: string,
  chatId: string,
  checks: {
    isForum: boolean;
    isAdmin: boolean;
    canManageTopics: boolean;
    canDeleteMessages: boolean;
    canPinMessages: boolean;
  }
): string {
  const mark = (ok: boolean) => (ok ? "<b>OK</b>" : "<b>Missing</b>");
  return [
    `<b>Setup Incomplete</b>`,
    `Cannot initialize workspace for <code>${escapeHTML(chatTitle)}</code> (<code>${escapeHTML(chatId)}</code>).`,
    `<blockquote>• Forum Topics enabled: ${mark(checks.isForum)}\n• Bot is Admin: ${mark(checks.isAdmin)}\n• Manage Topics right: ${mark(checks.canManageTopics)}\n• Delete Messages right: ${mark(checks.canDeleteMessages)}\n• Pin Messages right: ${mark(checks.canPinMessages)}</blockquote>`,
    `<i>Grant the missing rights in Group Settings and run /config again.</i>`,
  ].join("\n");
}

export function renderConfigReadyCard(chatTitle: string, tone: Tone): string {
  return [
    `<b>Workspace Ready</b> · <code>${escapeHTML(chatTitle)}</code>`,
    `<blockquote><b>Dashboard:</b> Created &amp; Pinned\n<b>Personal:</b> Ready for daily spends (default UPI)\n<b>Receipts:</b> Ready for photo &amp; PDF archiving\n<b>Audit Log:</b> Ready for full ledger history\n<b>Reminders:</b> Ready for alerts &amp; split nudges\n<b>Voice Tone:</b> <code>${tone}</code></blockquote>`,
    `<i>Next: Set your monthly pocket with /pocket 25000 or log your first spend in Personal (e.g., 2 shawarma 240).</i>`,
  ].join("\n");
}

export function renderHelpCard(): string {
  return [
    `<b>Wayfare Reference</b>`,
    ``,
    `<b>Personal Logging</b> <i>(Personal topic or DM)</i>`,
    `• <code>2 shawarma 240</code> · <code>1.5k shoes upi</code> · <code>yesterday 400 cab</code>`,
    `• <code>/today</code> · <code>/month</code> · <code>/recent</code> · <code>/export</code>`,
    ``,
    `<b>Pocket &amp; Personal Budgets</b>`,
    `• <code>/pocket 25000</code> — Set monthly income / pocket`,
    `• <code>/budget 18000</code> — Set monthly spend budget`,
    `• <code>/budget food 6000</code> — Set category budget`,
    ``,
    `<b>Events &amp; Event Groups</b> <i>(create any #Topic, e.g. #Goa2026)</i>`,
    `• <code>/members</code> · <code>/member add Jo, Viz</code> · <code>/member remove jo</code> · <code>/member merge jo @jo</code>`,
    `• <code>1200 dinner</code> · <code>by:jo 500 fuel</code> · <code>600 snacks pool cash</code>`,
    `• <code>900 cab @jo @viz</code> · <code>900 cab only:@jo @viz</code>`,
    `• <code>/deposit Jo 5000 [cash|upi]</code> — Add pool deposit`,
    `• <code>/pool</code> · <code>/pool swap 3000 upi cash</code> · <code>/pool atm 3000</code> · <code>/pool bank 2000</code>`,
    `• <code>/budget 20000</code> · <code>/budget +5000</code> — Set or adjust event budget`,
    `• <code>/settle</code> · <code>/report</code> · <code>/mirror</code>`,
    ``,
    `<b>Controls &amp; Settings</b>`,
    `• <code>/restore TX-XXXXXXXX</code> — Restore an undone record`,
    `• <code>/wipe</code> · <code>/hardwipe #Tag</code> — Archive or purge an event`,
    `• <code>/tone</code> · <code>/reminders on|off</code> · <code>/remind 850 note</code> · <code>/config</code>`,
  ].join("\n");
}

// ==========================================
// Group 2: Dynamic Pinned Dashboard & Budgets
// ==========================================
export function renderMonthlyDashboardCard(params: {
  yearMonth: string;
  pocketPaise: number;
  spendCapPaise: number;
  personalPaise: number;
  personalCount: number;
  tripSharePaise: number;
  activeTripsCount: number;
  daysLeft: number;
  topCategories: { category: string; spent_paise: number; cap_paise: number | null }[];
}): string {
  const {
    yearMonth,
    pocketPaise,
    spendCapPaise,
    personalPaise,
    personalCount,
    tripSharePaise,
    activeTripsCount,
    daysLeft,
    topCategories,
  } = params;

  const totalSpent = personalPaise + tripSharePaise;
  const effectiveBudget = spendCapPaise > 0 ? spendCapPaise : pocketPaise;
  const overBudget = effectiveBudget > 0 && totalSpent > effectiveBudget;
  const headerSuffix = overBudget ? ` · <b>Over Budget</b>` : ``;
  const ratio = effectiveBudget > 0 ? totalSpent / effectiveBudget : 0;
  const pct = effectiveBudget > 0 ? (ratio * 100).toFixed(1) : "0.0";

  const targetSave =
    pocketPaise > 0 && spendCapPaise > 0 && pocketPaise > spendCapPaise
      ? ` <i>(Target Save: ${escapeHTML(formatINR(pocketPaise - spendCapPaise))})</i>`
      : "";

  const statsLines: string[] = [];
  if (pocketPaise > 0) {
    statsLines.push(`<b>Monthly Pocket:</b> <code>${escapeHTML(formatINR(pocketPaise))}</code>`);
  }
  if (spendCapPaise > 0) {
    statsLines.push(`<b>Spend Budget:</b> <code>${escapeHTML(formatINR(spendCapPaise))}</code>${targetSave}`);
  } else if (pocketPaise === 0) {
    statsLines.push(`<b>Monthly Pocket:</b> <i>Not set (/pocket &lt;amount&gt;)</i>`);
  }

  if (overBudget) {
    statsLines.push(
      `<b>Total Spent:</b> <code>${escapeHTML(formatINR(totalSpent))}</code> (<code>+${escapeHTML(formatINR(totalSpent - effectiveBudget))}</code> over budget)`
    );
  } else {
    const pctStr = effectiveBudget > 0 ? ` (<code>${pct}%</code> of budget)` : "";
    statsLines.push(`<b>Total Spent:</b> <code>${escapeHTML(formatINR(totalSpent))}</code>${pctStr}`);
  }

  statsLines.push(
    `• Personal: <code>${escapeHTML(formatINR(personalPaise))}</code> (${personalCount} tx)`,
    `• Event Shares: <code>${escapeHTML(formatINR(tripSharePaise))}</code> (${activeTripsCount} active event${activeTripsCount === 1 ? "" : "s"})`
  );

  if (overBudget && pocketPaise > 0) {
    const pocketRem = pocketPaise - totalSpent;
    const safeDaily = Math.max(0, Math.floor(pocketRem / Math.max(1, daysLeft)));
    statsLines.push(
      `<b>Pocket Remaining:</b> <code>${escapeHTML(formatINR(pocketRem))}</code>`,
      `<b>Safe Daily (Pocket):</b> <code>${escapeHTML(formatINR(safeDaily))}/day</code> <i>(${daysLeft}d left)</i>`
    );
  } else if (effectiveBudget > 0) {
    const rem = Math.max(0, effectiveBudget - totalSpent);
    const safeDaily = Math.floor(rem / Math.max(1, daysLeft));
    statsLines.push(
      `<b>Budget Remaining:</b> <code>${escapeHTML(formatINR(rem))}</code>`,
      `<b>Safe Daily Spend:</b> <code>${escapeHTML(formatINR(safeDaily))}/day</code> <i>(${daysLeft}d left)</i>`
    );
  }

  const lines: string[] = [
    `<b>${escapeHTML(formatYearMonthLong(yearMonth))}</b> · Overview${headerSuffix}`,
    `<blockquote>${statsLines.join("\n")}</blockquote>`,
  ];

  if (effectiveBudget > 0) {
    lines.push(`<b>Budget:</b> <code>${progressBar(ratio)}</code> ${pct}%`);
  }

  if (topCategories.length > 0) {
    const catLines = topCategories.slice(0, 4).map((c) => {
      const share = sharePercent(c.spent_paise, totalSpent);
      if (c.cap_paise && c.cap_paise > 0) {
        const budgetPct = Math.round((c.spent_paise / c.cap_paise) * 100);
        return `• <b>${escapeHTML(c.category)}</b> — <code>${escapeHTML(formatINR(c.spent_paise))}</code> (${share}%) · ${budgetPct}% of <code>${escapeHTML(formatINR(c.cap_paise))}</code> budget`;
      }
      return `• <b>${escapeHTML(c.category)}</b> — <code>${escapeHTML(formatINR(c.spent_paise))}</code> (${share}%)`;
    });
    lines.push(``, `<b>Top Categories</b>`, ...catLines);
  }

  lines.push(``, `<i>Updated ${escapeHTML(formatISTTimeOnly())}</i>`);
  return lines.join("\n");
}

export function renderBudgetUpdatedCard(params: {
  yearMonth: string;
  pocketPaise: number;
  spendCapPaise: number;
  categoryUpdate?: { category: string; capPaise: number };
}): string {
  const lines = [
    `<b>Monthly Pocket:</b> <code>${escapeHTML(formatINR(params.pocketPaise))}</code>`,
    `<b>Monthly Spend Budget:</b> <code>${escapeHTML(formatINR(params.spendCapPaise))}</code>`,
  ];
  if (params.categoryUpdate) {
    lines.push(
      `<b>${escapeHTML(params.categoryUpdate.category)} Budget:</b> <code>${escapeHTML(formatINR(params.categoryUpdate.capPaise))}</code>`
    );
  }
  return [
    `<b>Budget Updated</b> · <code>${escapeHTML(formatYearMonthShort(params.yearMonth))}</code>`,
    `<blockquote>${lines.join("\n")}</blockquote>`,
    `<i>Pinned dashboard updated.</i>`,
  ].join("\n");
}

export function renderBudgetThresholdAlertCard(params: {
  category: string;
  spentPaise: number;
  capPaise: number;
  daysLeft: number;
}): string {
  const pct = ((params.spentPaise / Math.max(1, params.capPaise)) * 100).toFixed(1);
  const rem = params.capPaise - params.spentPaise;
  const remLabel =
    rem >= 0
      ? `<b>Remaining:</b> <code>${escapeHTML(formatINR(rem))}</code>`
      : `<b>Over Budget:</b> <code>+${escapeHTML(formatINR(Math.abs(rem)))}</code>`;
  return [
    `<b>Budget Notice</b> · <code>${escapeHTML(params.category)}</code>`,
    `<blockquote><b>Spent:</b> <code>${escapeHTML(formatINR(params.spentPaise))}</code> / <code>${escapeHTML(formatINR(params.capPaise))}</code> (<code>${pct}%</code>)\n${remLabel} <i>(${params.daysLeft}d left)</i></blockquote>`,
  ].join("\n");
}

// ==========================================
// Group 3: Personal & Event Expense Slips
// ==========================================
export function renderPersonalExpenseSlip(params: {
  txId: string;
  amountPaise: number;
  category: string;
  description: string;
  paymentMethod: PaymentMethod;
  expenseDate: string;
  hasReceipt: boolean;
}): string {
  const receiptLine = params.hasReceipt ? `\n<b>Receipt:</b> Attached` : "";
  const footer = params.hasReceipt ? "" : `\n<i>Reply with photo or PDF to archive receipt.</i>`;
  return [
    `<b>Personal</b> · <code>${escapeHTML(params.txId)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b> — ${escapeHTML(params.description)}`,
    `<blockquote><b>Category:</b> ${escapeHTML(params.category)}\n<b>Method:</b> ${escapeHTML(params.paymentMethod)}\n<b>Date:</b> ${escapeHTML(formatDisplayDate(params.expenseDate))}${receiptLine}</blockquote>${footer}`,
  ].join("\n");
}

export function renderTripExpenseSlip(params: {
  txId: string;
  amountPaise: number;
  category: string;
  description: string;
  payerLabel: string;
  eventTag: string;
  paymentSource: PaymentSource;
  paymentMethod: PaymentMethod;
  splitAmountsPaise: number[];
  hasReceipt: boolean;
  pendingSubmitter?: string;
  forEventGroup?: boolean;
}): string {
  const count = Math.max(1, params.splitAmountsPaise.length);
  const minAmt = params.splitAmountsPaise.length > 0 ? Math.min(...params.splitAmountsPaise) : params.amountPaise;
  const maxAmt = params.splitAmountsPaise.length > 0 ? Math.max(...params.splitAmountsPaise) : params.amountPaise;
  const splitSummary =
    minAmt === maxAmt
      ? `${count} way${count === 1 ? "" : "s"} (${formatINR(minAmt)}/ea)`
      : `${count} ways (${formatINR(minAmt)} – ${formatINR(maxAmt)})`;

  const sourceLine =
    params.paymentSource === "KITTY"
      ? `<b>Paid From:</b> Event Pool (${escapeHTML(params.paymentMethod)})`
      : `<b>Paid By:</b> <code>${escapeHTML(params.payerLabel)}</code> · <i>Out of Pocket</i>`;

  const receiptLine = params.hasReceipt ? `\n<b>Receipt:</b> Attached` : "";

  const header = params.pendingSubmitter
    ? `<b>Pending Verification</b> · <code>${escapeHTML(params.txId)}</code>\n<i>Submitted in Event Group by ${escapeHTML(params.pendingSubmitter)}</i>`
    : `<b>Expense</b> · <code>${escapeHTML(params.txId)}</code>`;

  const footer =
    params.pendingSubmitter || params.hasReceipt || params.forEventGroup
      ? ""
      : `\n<i>Reply with photo or PDF to archive receipt.</i>`;

  return [
    header,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b> — ${escapeHTML(params.description)}`,
    `<blockquote><b>Category:</b> ${escapeHTML(params.category)}\n${sourceLine}\n<b>Event:</b> <code>${escapeHTML(params.eventTag)}</code>\n<b>Split:</b> ${escapeHTML(splitSummary)}${receiptLine}</blockquote>${footer}`,
  ].join("\n");
}

export function renderCollabPendingAck(params: {
  txId: string;
  amountPaise: number;
  description: string;
  submitterLabel: string;
}): string {
  return [
    `<b>Submitted for Approval</b> · <code>${escapeHTML(params.txId)}</code>`,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b> — ${escapeHTML(params.description)} <i>(by ${escapeHTML(params.submitterLabel)})</i>`,
    `<i>Waiting for Event Manager confirmation.</i>`,
  ].join("\n");
}

export function renderPeriodSummaryCard(params: {
  title: string;
  subtitle: string;
  totalPaise: number;
  entries: { expense_date: string; category: string; description: string; amount_paise: number; payment_method: string }[];
}): string {
  const rows =
    params.entries.length > 0
      ? params.entries
          .slice(0, 15)
          .map(
            (e) =>
              `• <code>${escapeHTML(e.expense_date.slice(5))}</code> · <b>${escapeHTML(e.category)}</b> — ${escapeHTML(e.description)} · <code>${escapeHTML(formatINR(e.amount_paise))}</code> (${escapeHTML(e.payment_method)})`
          )
          .join("\n")
      : `• No expenses recorded.`;

  return [
    `<b>${escapeHTML(params.title)}</b> · <code>${escapeHTML(params.subtitle)}</code>`,
    `<blockquote><b>Total:</b> <code>${escapeHTML(formatINR(params.totalPaise))}</code> (${params.entries.length} entr${params.entries.length === 1 ? "y" : "ies"})</blockquote>`,
    rows,
  ].join("\n");
}

// ==========================================
// Group 4: Event Members Panel & Retroactive Split Prompt
// ==========================================
export function renderMembersPanelCard(params: {
  eventTag: string;
  members: ParticipantRecord[];
  eventManagerParticipantId: number | null;
  unmappedMembers?: UnmappedGroupMember[];
}): string {
  const unmapped = params.unmappedMembers ?? [];

  const memberLines =
    params.members.length > 0
      ? params.members.map((m) => {
          const isManager =
            params.eventManagerParticipantId !== null && m.id === params.eventManagerParticipantId;
          if (isManager) {
            return `• ${escapeHTML(m.display_name)} (Event Manager · Linked)`;
          }
          if (m.kind === "USER") {
            return `• ${escapeHTML(m.display_name)} (Linked)`;
          }
          return `• ${escapeHTML(m.display_name)} (Virtual Member)`;
        })
      : ["• No active members yet."];

  const unmappedSection: string[] = [
    ``,
    `<b>Unmapped Group Members (${unmapped.length})</b>`,
  ];

  if (unmapped.length > 0) {
    const unmappedLines = unmapped.map((u) => {
      const label = displayHandle(u.username, u.first_name);
      const seenSuffix = u.seen_in_event_tag
        ? ` - seen in <code>${escapeHTML(u.seen_in_event_tag)}</code>`
        : "";
      return `• ${escapeHTML(label)} - <code>${u.telegram_id}</code>${seenSuffix}`;
    });
    unmappedSection.push(`<blockquote>${unmappedLines.join("\n")}</blockquote>`);
  } else {
    unmappedSection.push(
      `<i>No unmapped users seen yet. Members appear here once they use a bot command or button in the Event Group.</i>`
    );
  }

  return [
    `<b>Event Members</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    ``,
    `<b>Active Ledger Members (${params.members.length})</b>`,
    `<blockquote>${memberLines.join("\n")}</blockquote>`,
    ...unmappedSection,
    ``,
    `<b>Commands</b>`,
    `• <code>/member add name</code> (virtual member)`,
    `• <code>/member add @username/telegram-id</code>`,
    `• <code>/member remove &lt;username/virtual alias&gt;</code>`,
    `• <code>/member merge &lt;virtual alias&gt; &lt;@username/telegram-id&gt;</code>`,
  ].join("\n");
}

export function renderRetroSplitPromptCard(params: {
  eventTag: string;
  addedNames: string[];
  expenseCount: number;
  expenseTotalPaise: number;
}): string {
  const who = params.addedNames.map((n) => `<code>${escapeHTML(n)}</code>`).join(", ");
  return [
    `<b>Include in Previous Expenses?</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    ``,
    `Should ${who} also bear previous full-group expenses in this event?`,
    `<blockquote>• ${pluralize(params.expenseCount, "Full-Group Expense", "Full-Group Expenses")}\n• Volume: <code>${escapeHTML(formatINR(params.expenseTotalPaise))}</code></blockquote>`,
    `<i>Custom partial splits (@mentions / only:) will remain untouched.</i>`,
  ].join("\n");
}

// ==========================================
// Group 5: Pool Deposits, Swaps, Budgets & Shortfalls
// ==========================================
export function renderDepositCard(params: {
  depId: string;
  eventTag: string;
  depositorLabel: string;
  custodianName: string;
  paymentMethod: KittyMethod;
  amountPaise: number;
  upiLeft: number;
  cashLeft: number;
}): string {
  const totalLeft = params.upiLeft + params.cashLeft;
  return [
    `<b>Pool Deposit</b> · <code>${escapeHTML(params.depId)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b> (<code>${params.paymentMethod}</code>) from <code>${escapeHTML(params.depositorLabel)}</code> into <code>${escapeHTML(params.eventTag)}</code>`,
    `<blockquote><b>Event Manager:</b> <code>${escapeHTML(params.custodianName)}</code>\n<b>Pool Left:</b> <code>${escapeHTML(formatINR(totalLeft))}</code> <i>(UPI ${escapeHTML(formatINR(params.upiLeft))} · Cash ${escapeHTML(formatINR(params.cashLeft))})</i></blockquote>`,
  ].join("\n");
}

export function renderKittySwapCard(params: {
  swapId: string;
  eventTag: string;
  fromMethod: KittyMethod;
  toMethod: KittyMethod;
  amountPaise: number;
  upiLeft: number;
  cashLeft: number;
}): string {
  const totalLeft = params.upiLeft + params.cashLeft;
  return [
    `<b>Pool Swap</b> · <code>${escapeHTML(params.swapId)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b> moved <code>${params.fromMethod}</code> → <code>${params.toMethod}</code> in <code>${escapeHTML(params.eventTag)}</code>`,
    `<blockquote><b>UPI Pool Left:</b> <code>${escapeHTML(formatINR(params.upiLeft))}</code>\n<b>Cash in Hand:</b> <code>${escapeHTML(formatINR(params.cashLeft))}</code>\n<b>Total Pool Left:</b> <code>${escapeHTML(formatINR(totalLeft))}</code></blockquote>`,
  ].join("\n");
}

export function renderExpenseShortfallCard(params: {
  txId: string;
  method: KittyMethod;
  txAmountPaise: number;
  availableBeforePaise: number;
  shortfallPaise: number;
}): string {
  const bucketLabel = params.method === "CASH" ? "Cash in Hand" : "UPI Pool";
  return [
    `<b>Pool Shortfall</b> · <code>${bucketLabel}</code>`,
    ``,
    `<code>${escapeHTML(params.txId)}</code> (<code>${escapeHTML(formatINR(params.txAmountPaise))}</code>) exceeded ${bucketLabel} (<code>${escapeHTML(formatINR(Math.max(0, params.availableBeforePaise)))}</code>) by <b>${escapeHTML(formatINR(params.shortfallPaise))}</b>.`,
    `<i>How was the extra ${escapeHTML(formatINR(params.shortfallPaise))} covered?</i>`,
  ].join("\n");
}

export function renderSwapShortfallCard(params: {
  fromMethod: KittyMethod;
  toMethod: KittyMethod;
  amountPaise: number;
  deficitPaise: number;
}): string {
  const bucketLabel = params.fromMethod === "CASH" ? "Cash in Hand" : "UPI Pool";
  return [
    `<b>Pool Deficit</b> · <code>${bucketLabel}</code>`,
    ``,
    `Swap moved <code>${escapeHTML(formatINR(params.amountPaise))}</code> to ${params.toMethod}, leaving ${bucketLabel} at <b>-${escapeHTML(formatINR(params.deficitPaise))}</b>.`,
    `<i>Did an event member contribute money that isn't logged yet?</i>`,
  ].join("\n");
}

export function renderCapConfirmCard(eventTag: string, currentCap: number, newCap: number): string {
  const delta = newCap - currentCap;
  const sign = delta >= 0 ? "+" : "";
  return [
    `<b>Confirm Budget Change</b> · <code>${escapeHTML(eventTag)}</code>`,
    `<blockquote><b>Current Budget:</b> <code>${escapeHTML(formatINR(currentCap))}</code>\n<b>Adjustment:</b> <code>${sign}${escapeHTML(formatINR(delta))}</code>\n<b>New Budget:</b> <code>${escapeHTML(formatINR(newCap))}</code></blockquote>`,
    `<i>Expires in 60 Seconds</i>`,
  ].join("\n");
}

export function renderCapAppliedCard(params: {
  adjId: string;
  eventTag: string;
  deltaPaise: number;
  prevCap: number;
  newCap: number;
}): string {
  const sign = params.deltaPaise >= 0 ? "+" : "";
  return [
    `<b>Event Budget Updated</b> · <code>${escapeHTML(params.adjId)}</code>`,
    ``,
    `<code>${escapeHTML(params.eventTag)}</code> budget changed by <b>${sign}${escapeHTML(formatINR(params.deltaPaise))}</b>`,
    `<blockquote><b>Previous:</b> <code>${escapeHTML(formatINR(params.prevCap))}</code>\n<b>Current:</b> <code>${escapeHTML(formatINR(params.newCap))}</code></blockquote>`,
  ].join("\n");
}

// ==========================================
// Group 6: Event Onboarding, Pool Status & Settlement Cards
// ==========================================
export function renderTopicOnboardingCard(params: {
  tag: string;
  custodianName: string;
  memberNames: string[];
  targetBudgetPaise: number;
  tone: Tone;
}): string {
  const budgetText = params.targetBudgetPaise > 0 ? formatINR(params.targetBudgetPaise) : "Not set";
  return [
    `<b>${escapeHTML(params.tag)}</b> · Event Ledger Active`,
    `<i>${voiceLine(params.tone, "topic_created")}</i>`,
    `<blockquote><b>Event Manager:</b> <code>${escapeHTML(params.custodianName)}</code>\n<b>Event Members (${params.memberNames.length}):</b> ${escapeHTML(params.memberNames.join(", "))}\n<b>Target Budget:</b> <code>${escapeHTML(budgetText)}</code></blockquote>`,
    `<i>Add event members: /member add Jo, Viz · Log: 1200 dinner · by:jo 500 fuel · 600 snacks pool</i>`,
  ].join("\n");
}

export function renderPoolStatusCard(summary: PoolSummary): string {
  const budgetRatio = summary.targetBudget > 0 ? summary.totalSpent / summary.targetBudget : 0;
  const poolRatio = summary.totalDeposited > 0 ? summary.kittySpent / summary.totalDeposited : 0;
  const budgetPct = summary.targetBudget > 0 ? `${(budgetRatio * 100).toFixed(1)}%` : "0.0%";
  const poolPct = summary.totalDeposited > 0 ? `${(poolRatio * 100).toFixed(1)}%` : "0.0%";

  return [
    `<b>Event Status</b> · <code>${escapeHTML(summary.tag)}</code>`,
    `<blockquote><b>Event Manager:</b> <code>${escapeHTML(summary.custodianName)}</code>\n<b>Event Members (${summary.memberNames.length}):</b> ${escapeHTML(summary.memberNames.join(", "))}\n<b>Target Budget:</b> <code>${escapeHTML(formatINR(summary.targetBudget))}</code>\n<b>Total Spent:</b> <code>${escapeHTML(formatINR(summary.totalSpent))}</code> (${budgetPct})\n\n<b>Pool Collected:</b> <code>${escapeHTML(formatINR(summary.totalDeposited))}</code> <i>(UPI ${escapeHTML(formatINR(summary.depositedUpi))} · Cash ${escapeHTML(formatINR(summary.depositedCash))})</i>\n<b>Pool Spent:</b> <code>${escapeHTML(formatINR(summary.kittySpent))}</code> <i>(UPI ${escapeHTML(formatINR(summary.kittySpentUpi))} · Cash ${escapeHTML(formatINR(summary.kittySpentCash))})</i>\n<b>UPI Pool Left:</b> <code>${escapeHTML(formatINR(summary.upiLeft))}</code>\n<b>Cash in Hand:</b> <code>${escapeHTML(formatINR(summary.cashLeft))}</code>\n<b>Total Pool Left:</b> <code>${escapeHTML(formatINR(summary.remainingLiquidity))}</code></blockquote>`,
    `<b>Budget:</b> <code>${progressBar(budgetRatio)}</code> ${budgetPct}`,
    `<b>Pool:</b> <code>${progressBar(poolRatio)}</code> ${poolPct}`,
    `<i>Updated ${escapeHTML(formatISTTimeOnly())}</i>`,
  ].join("\n");
}

export function renderSettlementOverviewCard(params: {
  eventTag: string;
  totalSpendPaise: number;
  memberLabels: string[];
  transfers: SettlementRecord[];
  parityDeltaPaise: number;
  parityAllowed?: boolean;
  tone: Tone;
}): string {
  const parityAllowed = params.parityAllowed ?? Math.abs(params.parityDeltaPaise) <= 100;
  const dustText =
    params.parityDeltaPaise === 0
      ? `${formatINR(0)} (Exact)`
      : parityAllowed
        ? `${formatINR(Math.abs(params.parityDeltaPaise))} (Within ₹1.00 parity)`
        : `${formatINR(params.parityDeltaPaise)} (Check Ledger)`;

  const transferSection =
    params.transfers.length > 0
      ? [
          ``,
          `<b>Pending Transfers</b>`,
          `<blockquote>${params.transfers
            .map(
              (t, idx) =>
                `${idx + 1}. <code>${escapeHTML(t.from_label)}</code> → <code>${escapeHTML(t.to_label)}</code> · <b>${escapeHTML(formatINR(t.amount_paise))}</b>${t.is_muted ? " <i>(Muted)</i>" : ""}`
            )
            .join("\n")}</blockquote>`,
        ]
      : [];

  const footer =
    params.transfers.length === 0
      ? `<i>${voiceLine(params.tone, "settled_clean")}</i>`
      : `<i>Tap Settlements to open and clear each pending transfer.</i>`;

  return [
    `<b>Settlement Summary</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    `<blockquote><b>Total Spend:</b> <code>${escapeHTML(formatINR(params.totalSpendPaise))}</code>\n<b>Event Members (${params.memberLabels.length}):</b> ${escapeHTML(params.memberLabels.join(", "))}\n<b>Transfers Needed:</b> ${params.transfers.length}\n<b>Rounding Dust:</b> <code>${escapeHTML(dustText)}</code></blockquote>`,
    ...transferSection,
    footer,
    `<i>Updated ${escapeHTML(formatISTTimeOnly())}</i>`,
  ].join("\n");
}

export function renderSettlementsListCard(params: {
  eventTag: string;
  totalCount: number;
  page: number;
  totalPages: number;
}): string {
  if (params.totalCount === 0) {
    return [
      `<b>Pending Settlements</b> · <code>${escapeHTML(params.eventTag)}</code>`,
      ``,
      `<i>All settled — no transfers pending.</i>`,
    ].join("\n");
  }

  const pageLine =
    params.totalPages > 1 ? `\n<b>Page:</b> ${params.page} of ${params.totalPages}` : "";

  return [
    `<b>Pending Settlements</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    `<blockquote><b>Pending Transfers:</b> ${params.totalCount}${pageLine}</blockquote>`,
    `<i>Select a transfer below to view details, mark paid, or mute.</i>`,
  ].join("\n");
}

export function renderIndividualSettlementCard(
  settlement: SettlementRecord,
  debtorNet?: ParticipantNet
): string {
  const details = debtorNet
    ? [
        `<b>Event:</b> <code>${escapeHTML(settlement.event_tag)}</code>`,
        `<b>Paid Out of Pocket:</b> <code>${escapeHTML(formatINR(debtorNet.paidOutOfPocket))}</code>`,
        `<b>Pool Deposited:</b> <code>${escapeHTML(formatINR(debtorNet.kittyDeposited))}</code>`,
        `<b>Pool Held (Net):</b> <code>${escapeHTML(formatINR(debtorNet.kittyHeldNet))}</code>`,
        `<b>Total Event Share:</b> <code>-${escapeHTML(formatINR(debtorNet.totalShare))}</code>`,
        `<b>Settled So Far:</b> <code>${escapeHTML(formatINR(debtorNet.settledDelta))}</code>`,
        `<b>Net Balance:</b> <code>${escapeHTML(formatINR(debtorNet.balance))}</code>`,
      ].join("\n")
    : `<b>Event:</b> <code>${escapeHTML(settlement.event_tag)}</code>`;

  const muteSuffix = settlement.is_muted ? ` · <i>Muted</i>` : "";

  return [
    `<b>Settlement</b> · <code>${escapeHTML(settlement.id)}</code>${muteSuffix}`,
    ``,
    `<code>${escapeHTML(settlement.from_label)}</code> → <code>${escapeHTML(settlement.to_label)}</code> · <b>${escapeHTML(formatINR(settlement.amount_paise))}</b>`,
    `<blockquote>${details}</blockquote>`,
  ].join("\n");
}

export function renderSplitDetailClearedCard(
  settlement: SettlementRecord,
  markedByLabel: string
): string {
  return [
    `<b>Settlement Cleared</b> · <code>${escapeHTML(settlement.id)}</code>`,
    ``,
    `<s><code>${escapeHTML(settlement.from_label)}</code> → <code>${escapeHTML(settlement.to_label)}</code> · ${escapeHTML(formatINR(settlement.amount_paise))}</s>`,
    `<blockquote><b>Event:</b> <code>${escapeHTML(settlement.event_tag)}</code>\n<b>Marked Paid By:</b> <code>${escapeHTML(markedByLabel)}</code>\n<b>Cleared At:</b> ${escapeHTML(formatISTNow())}</blockquote>`,
  ].join("\n");
}

// ==========================================
// Group 7: Event Group Mirroring
// ==========================================
export function renderMirrorPairingCard(params: {
  eventTag: string;
  token: string;
  mode: MirrorMode;
}): string {
  const modeDesc =
    params.mode === "COLLAB"
      ? "<code>Collab</code> <i>(event members submit via /add or receipt replies; Event Manager verifies)</i>"
      : "<code>Read-Only</code> <i>(event members view live updates; only the Event Manager logs)</i>";

  return [
    `<b>Link Event Group</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    ``,
    `Connect an Event Group Chat to mirror live event updates and balances.`,
    `<blockquote><b>Mode:</b> ${modeDesc}\n<b>Pairing Code:</b> <code>${escapeHTML(params.token)}</code> <i>(expires in 120s)</i></blockquote>`,
    `<i>Tap <b>Select Event Group</b> below, or add Wayfare manually and send /mirror ${escapeHTML(params.token)} inside the Event Group (or /mirror &lt;group_id&gt; here).</i>`,
  ].join("\n");
}

export function renderMirrorActiveCard(eventTag: string, mirror: EventMirrorRecord): string {
  const modeLabel = mirror.mode === "COLLAB" ? "Collab" : "Read-Only";
  return [
    `<b>Event Group Connected</b> · <code>${escapeHTML(eventTag)}</code>`,
    `<blockquote><b>Event Group:</b> ${escapeHTML(mirror.mirror_title)} (<code>${escapeHTML(mirror.mirror_chat_id)}</code>)\n<b>Mode:</b> <code>${modeLabel}</code>\n<b>Status:</b> Live</blockquote>`,
  ].join("\n");
}

export function renderMirrorTestCard(eventTag: string, mirror: EventMirrorRecord): string {
  const modeLabel = mirror.mode === "COLLAB" ? "Collab" : "Read-Only";
  return [
    `<b>Wayfare Connection Test</b> · <code>${escapeHTML(eventTag)}</code>`,
    `<blockquote><b>Status:</b> Connected &amp; Ready\n<b>Mode:</b> <code>${modeLabel}</code>\n<b>Checked At:</b> ${escapeHTML(formatISTNow())}</blockquote>`,
    `<i>Live updates from ${escapeHTML(eventTag)} are mirroring here normally.</i>`,
  ].join("\n");
}

export function renderMirrorModeNotice(eventTag: string, mode: MirrorMode): string {
  if (mode === "COLLAB") {
    return [
      `<b>${escapeHTML(eventTag)}</b> · Collab Mode On`,
      `Submit expenses with <code>/add 1200 dinner</code> or reply to any slip with a receipt <i>(verified by the Event Manager before posting)</i>.`,
    ].join("\n");
  }
  return [
    `<b>${escapeHTML(eventTag)}</b> · Read-Only Mode On`,
    `Event member submissions paused. Live updates and balances will continue mirroring here.`,
  ].join("\n");
}

export function renderPendingReceiptVerifyCaption(params: {
  txId: string;
  amountPaise: number;
  description: string;
  eventTag: string;
  submitterLabel: string;
}): string {
  return [
    `<b>Pending Receipt</b> · <code>${escapeHTML(params.txId)}</code>`,
    `<i>Submitted in Event Group by ${escapeHTML(params.submitterLabel)}</i>`,
    `<blockquote><b>Expense:</b> <code>${escapeHTML(formatINR(params.amountPaise))}</code> — ${escapeHTML(params.description)}\n<b>Event:</b> <code>${escapeHTML(params.eventTag)}</code></blockquote>`,
  ].join("\n");
}

export function renderReceiptIndexCaption(params: {
  txId: string;
  amountPaise: number;
  description: string;
  scope: string;
  payerLabel: string;
}): string {
  return [
    `<b>Receipt</b> · <code>${escapeHTML(params.txId)}</code>`,
    `<blockquote><b>Amount:</b> <code>${escapeHTML(formatINR(params.amountPaise))}</code>\n<b>Item:</b> ${escapeHTML(params.description)}\n<b>Scope:</b> <code>${escapeHTML(params.scope)}</code>\n<b>Paid By:</b> <code>${escapeHTML(params.payerLabel)}</code>\n<b>Archived:</b> ${escapeHTML(formatISTNow())}</blockquote>`,
  ].join("\n");
}

export function renderReceiptArchivedReply(txId: string, tone: Tone): string {
  return [
    `<b>Receipt Archived</b> · <code>${escapeHTML(txId)}</code>`,
    `<i>${voiceLine(tone, "receipt_archived")}</i>`,
  ].join("\n");
}

// ==========================================
// Group 8: Alerts, Reminders, Digest, Tone, Wipe, Audit
// ==========================================
export function renderWipeConfirmCard(eventTag: string, stats: EventStats, hard: boolean): string {
  if (hard) {
    const scopeItems = [
      `• ${pluralize(stats.txCount, "Expense Record", "Expense Records")}`,
      `• ${pluralize(stats.depositCount, "Deposit", "Deposits")}`,
      `• ${pluralize(stats.swapCount, "Swap", "Swaps")}`,
      `• ${pluralize(stats.settlementCount, "Settlement", "Settlements")}`,
    ];
    return [
      `<b>Confirm Permanent Purge</b> · <code>${escapeHTML(eventTag)}</code>`,
      ``,
      `What will be permanently removed from the system?`,
      `<blockquote>${scopeItems.join("\n")}</blockquote>`,
      `<b>Volume:</b> <code>${escapeHTML(formatINR(stats.txTotalPaise))}</code>`,
      `<b>Recovery:</b> <b>Impossible</b>`,
      ``,
      `<b>This action cannot be undone.</b>`,
      ``,
      `<i>Expires in 60 Seconds</i>`,
    ].join("\n");
  }

  const archiveItems = [
    `• ${pluralize(stats.txCount, "Expense Record", "Expense Records")}`,
    `• ${pluralize(stats.depositCount, "Deposit", "Deposits")}`,
  ];
  if (stats.swapCount > 0) {
    archiveItems.push(`• ${pluralize(stats.swapCount, "Swap", "Swaps")}`);
  }
  archiveItems.push(`• ${pluralize(stats.settlementCount, "Settlement", "Settlements")}`);

  return [
    `<b>Confirm Archive</b> · <code>${escapeHTML(eventTag)}</code>`,
    ``,
    `What will be hidden from active balances?`,
    `<blockquote>${archiveItems.join("\n")}</blockquote>`,
    `<b>Volume:</b> <code>${escapeHTML(formatINR(stats.txTotalPaise))}</code>`,
    `<b>Recovery:</b> Reversible Anytime`,
    ``,
    `Archived records can be restored at any time. Any linked Event Group will also be disconnected.`,
    ``,
    `<i>Expires in 60 Seconds</i>`,
  ].join("\n");
}

export function renderWipedEventCard(eventTag: string): string {
  return [
    `<b>Event Archived</b> · <code>${escapeHTML(eventTag)}</code>`,
    `<code>${escapeHTML(eventTag)}</code> is archived and hidden from active ledgers.`,
  ].join("\n");
}

export function renderToneSettingsCard(activeTone: Tone, notice?: string): string {
  const lines = [
    `<b>Voice Settings</b>`,
    ``,
    `<b>Active Tone:</b> <code>${activeTone}</code>`,
    `<i>Applies only to conversational replies, nudges, and confirmations. Financial slips, dashboards, and reports always stay clean.</i>`,
  ];
  if (notice) lines.push(``, `<i>${notice}</i>`);
  return lines.join("\n");
}

export function renderSplitReminderCard(params: {
  settlementId: string;
  eventTag: string;
  debtorLabel: string;
  creditorLabel: string;
  amountPaise: number;
  createdAt: string;
  tone: Tone;
  isMuted?: boolean;
}): string {
  const days = daysSince(params.createdAt);
  const ageText = days === 0 ? "Today" : `${days} day${days === 1 ? "" : "s"}`;
  const muteSuffix = params.isMuted ? ` · <i>Muted</i>` : "";
  return [
    `<b>Pending Settlement</b> · <code>${escapeHTML(params.eventTag)}</code>${muteSuffix}`,
    `<i>${voiceLine(params.tone, "nudge_header")}</i>`,
    `<blockquote><b>From:</b> <code>${escapeHTML(params.debtorLabel)}</code>\n<b>Pay To:</b> <code>${escapeHTML(params.creditorLabel)}</code>\n<b>Amount:</b> <code>${escapeHTML(formatINR(params.amountPaise))}</code>\n<b>Age:</b> ${ageText} · <b>Ref:</b> <code>${escapeHTML(params.settlementId)}</code></blockquote>`,
  ].join("\n");
}

export function renderManualReminderCard(params: {
  title: string;
  amountPaise: number;
}): string {
  const amtLine =
    params.amountPaise > 0
      ? `\n<b>Amount:</b> <code>${escapeHTML(formatINR(params.amountPaise))}</code>`
      : "";
  return [
    `<b>Reminder</b>`,
    `<blockquote><b>Note:</b> ${escapeHTML(params.title)}${amtLine}</blockquote>`,
  ].join("\n");
}

export function renderLowKittyAlertCard(summary: PoolSummary): string {
  const pct =
    summary.totalDeposited > 0
      ? ((summary.kittySpent / summary.totalDeposited) * 100).toFixed(0)
      : "100";
  return [
    `<b>Low Pool Alert</b> · <code>${escapeHTML(summary.tag)}</code>`,
    `<blockquote><b>Pool Used:</b> <code>${pct}%</code>\n<b>Deposited:</b> <code>${escapeHTML(formatINR(summary.totalDeposited))}</code>\n<b>Pool Spent:</b> <code>${escapeHTML(formatINR(summary.kittySpent))}</code>\n<b>UPI Pool Left:</b> <code>${escapeHTML(formatINR(summary.upiLeft))}</code>\n<b>Cash in Hand:</b> <code>${escapeHTML(formatINR(summary.cashLeft))}</code></blockquote>`,
    `<i>Top up with /deposit &lt;member&gt; &lt;amount&gt; inside ${escapeHTML(summary.tag)}.</i>`,
  ].join("\n");
}

export function renderMonthlyDigestCard(params: {
  yearMonth: string;
  pocketPaise: number;
  personalPaise: number;
  eventSharePaise: number;
  txCount: number;
  categories: { category: string; total_paise: number; tx_count: number }[];
  aiAudit: string;
}): string {
  const total = params.personalPaise + params.eventSharePaise;
  const savedLine =
    params.pocketPaise > 0
      ? `\n<b>Net Saved:</b> <code>${escapeHTML(formatINR(params.pocketPaise - total))}</code> (${(((params.pocketPaise - total) / params.pocketPaise) * 100).toFixed(1)}%)`
      : "";
  const pocketLine =
    params.pocketPaise > 0
      ? `<b>Monthly Pocket:</b> <code>${escapeHTML(formatINR(params.pocketPaise))}</code>\n`
      : "";

  const catLines =
    params.categories.length > 0
      ? params.categories
          .slice(0, 5)
          .map((c) => {
            const pct = sharePercent(c.total_paise, total);
            return `• <b>${escapeHTML(c.category)}</b> — <code>${escapeHTML(formatINR(c.total_paise))}</code> (${pct}% · ${c.tx_count} tx)`;
          })
          .join("\n")
      : "• No expenses recorded.";

  return [
    `<b>Monthly Digest</b> · <code>${escapeHTML(formatYearMonthShort(params.yearMonth))}</code>`,
    `<blockquote>${pocketLine}<b>Personal Spend:</b> <code>${escapeHTML(formatINR(params.personalPaise))}</code>\n<b>Your Event Shares:</b> <code>${escapeHTML(formatINR(params.eventSharePaise))}</code>\n<b>Total Burn:</b> <code>${escapeHTML(formatINR(total))}</code> (${params.txCount} tx)${savedLine}</blockquote>`,
    `<b>Top Categories</b>`,
    catLines,
    ``,
    `<b>Audit Note</b>`,
    `<blockquote><i>${escapeHTML(params.aiAudit)}</i></blockquote>`,
  ].join("\n");
}

export function renderAuditLine(action: string, actorLabel: string, details: string): string {
  return `<code>${escapeHTML(formatISTNow())}</code> · <code>${escapeHTML(action)}</code> · <code>${escapeHTML(actorLabel)}</code> ${escapeHTML(details)}`;
}
