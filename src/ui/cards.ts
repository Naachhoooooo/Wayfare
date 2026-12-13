// Wayfare v3.4 — Swiss-Grade Minimalist Telegram HTML Card Catalog
// 4-Zone Editorial Grammar: Quiet Header · Focal Anchor · 30-char Tabular Grid · Quiet Footer.
// Data & Ledger Layer stays strictly tone-free; Voice Layer applies only to conversational subtitles.

import { displayHandle, formatINR } from "../domain/money";
import {
  EventMirrorRecord,
  EventRecord,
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
  swissCategoryTable,
  swissTable,
  SwissTableRow,
  truncateLabel,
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
// Group 1: Onboarding & Reference
// ==========================================
export function renderStartCard(configured: boolean): string {
  if (configured) {
    return [
      `<b>Wayfare</b> · Active`,
      ``,
      `Personal expense ledger &amp; event accountant.`,
      `<blockquote>• Log daily spends in <b>Personal</b> or directly in DM.\n• Create any <code>#Topic</code> in your Supergroup to start an event.\n• Run <code>/help</code> for the command reference.</blockquote>`,
    ].join("\n");
  }

  return [
    `<b>Wayfare</b> · Setup`,
    ``,
    `Personal expense ledger &amp; event accountant.`,
    `<blockquote>1. Create a private Supergroup and enable <b>Topics</b>.\n2. Add this bot as Admin with <b>Manage Topics</b>, <b>Delete Messages</b>, and <b>Pin Messages</b>.\n3. Run <code>/config</code> inside that group (or send <code>/config -100xxxxxxxxxx</code> here).</blockquote>`,
    `<i>Locked exclusively to your Event Manager account.</i>`,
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
  const mark = (ok: boolean) => (ok ? "OK" : "Missing");
  return [
    `<b>Setup Incomplete</b> · <code>${escapeHTML(chatTitle)}</code>`,
    `<i>Chat ID: ${escapeHTML(chatId)}</i>`,
    ``,
    swissTable([
      { label: "Forum Topics", value: mark(checks.isForum) },
      { label: "Bot is Admin", value: mark(checks.isAdmin) },
      { label: "Manage Topics", value: mark(checks.canManageTopics) },
      { label: "Delete Messages", value: mark(checks.canDeleteMessages) },
      { label: "Pin Messages", value: mark(checks.canPinMessages) },
    ]),
    `<i>Grant missing permissions in Group Settings and run /config again.</i>`,
  ].join("\n");
}

export function renderConfigReadyCard(chatTitle: string, tone: Tone): string {
  return [
    `<b>Workspace Ready</b> · <code>${escapeHTML(chatTitle)}</code>`,
    ``,
    swissTable([
      { label: "Dashboard", value: "Pinned" },
      { label: "Personal", value: "Default UPI" },
      { label: "Receipts", value: "Photo & PDF" },
      { label: "Audit Log", value: "Active" },
      { label: "Reminders", value: "Active" },
      "---",
      { label: "Voice Tone", value: tone },
    ]),
    `<i>Set your monthly pocket with /pocket 25000 or log in Personal (e.g. 2 shawarma 240).</i>`,
  ].join("\n");
}

export function renderHelpCard(): string {
  return [
    `<b>Wayfare</b> · Command Reference`,
    ``,
    `<b>Personal Ledger</b> <i>(Personal topic or DM)</i>`,
    `• <code>2 shawarma 240</code> · <code>1.5k shoes upi</code> · <code>yesterday 400 cab</code>`,
    `• <code>/today</code> · <code>/month</code> · <code>/recent</code> · <code>/export</code>`,
    ``,
    `<b>Pocket &amp; Budgets</b>`,
    `• <code>/pocket 25000</code> — Monthly pocket`,
    `• <code>/budget 18000</code> · <code>/budget food 6000</code>`,
    ``,
    `<b>Events &amp; Event Groups</b> <i>(any #Topic, e.g. #Goa2026)</i>`,
    `• <code>/members</code> · <code>/member add Jo, Viz</code> · <code>/member remove jo</code> · <code>/member merge jo @jo</code>`,
    `• <code>1200 dinner</code> · <code>by:jo 500 fuel</code> · <code>600 snacks pool cash</code>`,
    `• <code>900 cab @jo @viz</code> · <code>900 cab only:@jo @viz</code>`,
    `• <code>/deposit Jo 5000 [cash|upi]</code> — Pool deposit`,
    `• <code>/pool</code> · <code>/pool swap 3000 upi cash</code> · <code>/pool atm 3000</code> · <code>/pool bank 2000</code>`,
    `• <code>/budget 20000</code> · <code>/budget +5000</code> — Event budget`,
    `• <code>/settle</code> · <code>/report</code> · <code>/mirror</code>`,
    ``,
    `<b>Controls</b>`,
    `• <code>/restore TX-XXXXXXXX</code> · <code>/wipe</code> · <code>/hardwipe #Tag</code>`,
    `• <code>/tone</code> · <code>/reminders on|off</code> · <code>/remind 850 note</code> · <code>/config</code>`,
  ].join("\n");
}

// ==========================================
// Group 2: Pinned Monthly Dashboard, Active Events & Budgets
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

  // Zone 2: Dominant Focal Anchor
  const heroLines: string[] = [];
  if (overBudget) {
    heroLines.push(
      `<b>${escapeHTML(formatINR(totalSpent))}</b>  <i>+${escapeHTML(formatINR(totalSpent - effectiveBudget))} over budget</i>`
    );
  } else if (effectiveBudget > 0) {
    heroLines.push(
      `<b>${escapeHTML(formatINR(totalSpent))}</b>  <i>of ${escapeHTML(formatINR(effectiveBudget))}</i>`
    );
  } else {
    heroLines.push(`<b>${escapeHTML(formatINR(totalSpent))}</b>  <i>total spent</i>`);
  }

  if (effectiveBudget > 0) {
    heroLines.push(`<code>${progressBar(ratio)}</code>  ${pct}%`);
  }

  // Zone 3: Swiss 30-char Tabular Ledger
  const ledgerRows: SwissTableRow[] = [
    { label: `Personal (${personalCount} tx)`, value: formatINR(personalPaise) },
    {
      label: `Event Shares (${activeTripsCount})`,
      value: formatINR(tripSharePaise),
    },
  ];

  if (pocketPaise > 0 && spendCapPaise > 0) {
    ledgerRows.push("---");
    ledgerRows.push({ label: "Monthly Pocket", value: formatINR(pocketPaise) });
    if (pocketPaise > spendCapPaise) {
      ledgerRows.push({ label: "Target Save", value: formatINR(pocketPaise - spendCapPaise) });
    }
  }

  if (overBudget && pocketPaise > 0) {
    const pocketRem = pocketPaise - totalSpent;
    const safeDaily = Math.max(0, Math.floor(pocketRem / Math.max(1, daysLeft)));
    ledgerRows.push(
      "---",
      { label: "Pocket Left", value: formatINR(pocketRem) },
      { label: "Safe Daily", value: `${formatINR(safeDaily)}/d` }
    );
  } else if (effectiveBudget > 0) {
    const rem = Math.max(0, effectiveBudget - totalSpent);
    const safeDaily = Math.floor(rem / Math.max(1, daysLeft));
    ledgerRows.push(
      "---",
      { label: "Budget Left", value: formatINR(rem) },
      { label: "Safe Daily", value: `${formatINR(safeDaily)}/d` }
    );
  } else {
    ledgerRows.push("---", { label: "Monthly Pocket", value: "Not set" });
  }

  const lines: string[] = [
    `<b>${escapeHTML(formatYearMonthLong(yearMonth))}</b> · Ledger${headerSuffix}`,
    ``,
    ...heroLines,
    ``,
    swissTable(ledgerRows),
  ];

  if (topCategories.length > 0) {
    const top4 = topCategories.slice(0, 4);
    const catTable = swissCategoryTable(
      top4.map((c) => ({
        category: c.category,
        pct: sharePercent(c.spent_paise, totalSpent),
        amount: formatINR(c.spent_paise),
      }))
    );
    lines.push(``, `<b>Top Categories</b>`, catTable);

    const budgeted = top4.filter((c) => c.cap_paise && c.cap_paise > 0);
    if (budgeted.length > 0) {
      const capNotes = budgeted.map((c) => {
        const capPct = Math.round((c.spent_paise / (c.cap_paise as number)) * 100);
        return `${escapeHTML(c.category)} ${capPct}% of ${escapeHTML(formatINR(c.cap_paise as number))}`;
      });
      lines.push(`<i>Budgets: ${capNotes.join(" · ")}</i>`);
    }
  }

  const pocketHint = effectiveBudget === 0 ? ` · Set /pocket &lt;amount&gt;` : "";
  lines.push(``, `<i>${daysLeft}d left · ${activeTripsCount} active event${activeTripsCount === 1 ? "" : "s"} · Updated ${escapeHTML(formatISTTimeOnly())}${pocketHint}</i>`);
  return lines.join("\n");
}

export function renderActiveEventsCard(events: EventRecord[]): string {
  if (events.length === 0) {
    return [
      `<b>Active Events</b> · <code>0</code>`,
      ``,
      `<i>No active events yet. Create any #Topic in your Supergroup to start one.</i>`,
    ].join("\n");
  }

  const rows: SwissTableRow[] = events.slice(0, 10).map((e) => ({
    label: e.tag,
    value: e.target_budget_paise > 0 ? formatINR(e.target_budget_paise) : "No budget",
  }));

  return [
    `<b>Active Events</b> · <code>${events.length}</code>`,
    ``,
    swissTable(rows),
    `<i>Select an event below to open its live pool and settlements.</i>`,
  ].join("\n");
}

export function renderBudgetUpdatedCard(params: {
  yearMonth: string;
  pocketPaise: number;
  spendCapPaise: number;
  categoryUpdate?: { category: string; capPaise: number };
}): string {
  const rows: SwissTableRow[] = [
    { label: "Monthly Pocket", value: formatINR(params.pocketPaise) },
    { label: "Spend Budget", value: formatINR(params.spendCapPaise) },
  ];
  if (params.categoryUpdate) {
    rows.push("---", {
      label: `${params.categoryUpdate.category} Budget`,
      value: formatINR(params.categoryUpdate.capPaise),
    });
  }
  return [
    `<b>Budget Updated</b> · <code>${escapeHTML(formatYearMonthShort(params.yearMonth))}</code>`,
    ``,
    swissTable(rows),
    `<i>Pinned dashboard updated.</i>`,
  ].join("\n");
}

export function renderBudgetThresholdAlertCard(params: {
  category: string;
  spentPaise: number;
  capPaise: number;
  daysLeft: number;
}): string {
  const ratio = params.spentPaise / Math.max(1, params.capPaise);
  const pct = (ratio * 100).toFixed(1);
  const rem = params.capPaise - params.spentPaise;

  return [
    `<b>Budget Notice</b> · <code>${escapeHTML(params.category)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.spentPaise))}</b>  <i>of ${escapeHTML(formatINR(params.capPaise))} budget</i>`,
    `<code>${progressBar(ratio)}</code>  ${pct}%`,
    ``,
    swissTable([
      rem >= 0
        ? { label: "Remaining", value: formatINR(rem) }
        : { label: "Over Budget", value: `+${formatINR(Math.abs(rem))}` },
      { label: "Month Left", value: `${params.daysLeft}d` },
    ]),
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
  const rows: SwissTableRow[] = [
    { label: "Category", value: params.category },
    { label: "Method", value: params.paymentMethod },
    { label: "Date", value: formatDisplayDate(params.expenseDate) },
  ];
  if (params.hasReceipt) {
    rows.push({ label: "Receipt", value: "Attached" });
  }

  const lines = [
    `<b>Personal</b> · <code>${escapeHTML(params.txId)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b> — ${escapeHTML(params.description)}`,
    ``,
    swissTable(rows),
  ];
  if (!params.hasReceipt) {
    lines.push(`<i>Reply with photo or PDF to archive receipt.</i>`);
  }
  return lines.join("\n");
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
  const splitValue =
    minAmt === maxAmt
      ? `${count}× ${formatINR(minAmt)}`
      : `${count} ways (${formatINR(minAmt)}–${formatINR(maxAmt)})`;

  const sourceRow: SwissTableRow =
    params.paymentSource === "KITTY"
      ? { label: "Paid From", value: `Pool (${params.paymentMethod})` }
      : { label: "Paid By", value: params.payerLabel };

  const rows: SwissTableRow[] = [
    { label: "Category", value: params.category },
    sourceRow,
    { label: "Event", value: params.eventTag },
    { label: "Split", value: splitValue },
  ];
  if (params.hasReceipt) {
    rows.push({ label: "Receipt", value: "Attached" });
  }

  const header = params.pendingSubmitter
    ? `<b>Pending Verification</b> · <code>${escapeHTML(params.txId)}</code>\n<i>Submitted in Event Group by ${escapeHTML(params.pendingSubmitter)}</i>`
    : `<b>Expense</b> · <code>${escapeHTML(params.txId)}</code>`;

  const lines = [
    header,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b> — ${escapeHTML(params.description)}`,
    ``,
    swissTable(rows),
  ];

  if (!params.pendingSubmitter && !params.hasReceipt && !params.forEventGroup) {
    lines.push(`<i>Reply with photo or PDF to archive receipt.</i>`);
  }

  return lines.join("\n");
}

export function renderCollabPendingAck(params: {
  txId: string;
  amountPaise: number;
  description: string;
  submitterLabel: string;
}): string {
  return [
    `<b>Submitted for Approval</b> · <code>${escapeHTML(params.txId)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b> — ${escapeHTML(params.description)}`,
    `<i>Submitted by ${escapeHTML(params.submitterLabel)} · Waiting for Event Manager confirmation.</i>`,
  ].join("\n");
}

export function renderPeriodSummaryCard(params: {
  title: string;
  subtitle: string;
  totalPaise: number;
  entries: { expense_date: string; category: string; description: string; amount_paise: number; payment_method: string }[];
}): string {
  const countLabel = `${params.entries.length} ${params.entries.length === 1 ? "entry" : "entries"}`;

  if (params.entries.length === 0) {
    return [
      `<b>${escapeHTML(params.title)}</b> · <code>${escapeHTML(params.subtitle)}</code>`,
      ``,
      `<b>${escapeHTML(formatINR(0))}</b>  <i>0 entries</i>`,
      `<i>No expenses recorded in this period.</i>`,
    ].join("\n");
  }

  const rows = params.entries
    .slice(0, 15)
    .map(
      (e) =>
        `• <code>${escapeHTML(e.expense_date.slice(5))}</code> · ${escapeHTML(truncateLabel(e.description, 22))} · <b>${escapeHTML(formatINR(e.amount_paise))}</b> <i>(${escapeHTML(e.category)})</i>`
    )
    .join("\n");

  const quoteTag = params.entries.length > 8 ? "<blockquote expandable>" : "<blockquote>";

  return [
    `<b>${escapeHTML(params.title)}</b> · <code>${escapeHTML(params.subtitle)}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(params.totalPaise))}</b>  <i>${countLabel}</i>`,
    ``,
    `${quoteTag}${rows}</blockquote>`,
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
    ``,
    swissTable([
      { label: "Full-Group Expenses", value: String(params.expenseCount) },
      { label: "Volume", value: formatINR(params.expenseTotalPaise) },
    ]),
    `<i>Custom partial splits (@mentions / only:) remain untouched.</i>`,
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
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b>  <i>${params.paymentMethod} from ${escapeHTML(params.depositorLabel)}</i>`,
    ``,
    swissTable([
      { label: "Event", value: params.eventTag },
      { label: "Event Manager", value: params.custodianName },
      "---",
      { label: "UPI Pool Left", value: formatINR(params.upiLeft) },
      { label: "Cash in Hand", value: formatINR(params.cashLeft) },
      { label: "Total Pool Left", value: formatINR(totalLeft) },
    ]),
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
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b>  <i>${params.fromMethod} → ${params.toMethod} (${escapeHTML(params.eventTag)})</i>`,
    ``,
    swissTable([
      { label: "UPI Pool Left", value: formatINR(params.upiLeft) },
      { label: "Cash in Hand", value: formatINR(params.cashLeft) },
      "---",
      { label: "Total Pool Left", value: formatINR(totalLeft) },
    ]),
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
    `<b>${escapeHTML(formatINR(params.shortfallPaise))}</b>  <i>shortfall on ${escapeHTML(params.txId)}</i>`,
    ``,
    swissTable([
      { label: "Expense", value: formatINR(params.txAmountPaise) },
      { label: bucketLabel, value: formatINR(Math.max(0, params.availableBeforePaise)) },
      "---",
      { label: "Shortfall", value: formatINR(params.shortfallPaise) },
    ]),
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
    `<b>-${escapeHTML(formatINR(params.deficitPaise))}</b>  <i>after ${params.fromMethod} → ${params.toMethod} swap</i>`,
    ``,
    swissTable([
      { label: "Swap Amount", value: formatINR(params.amountPaise) },
      { label: `${bucketLabel} Deficit`, value: `-${formatINR(params.deficitPaise)}` },
    ]),
    `<i>Did an event member contribute money that isn't logged yet?</i>`,
  ].join("\n");
}

export function renderCapConfirmCard(eventTag: string, currentCap: number, newCap: number): string {
  const delta = newCap - currentCap;
  const sign = delta >= 0 ? "+" : "";
  return [
    `<b>Confirm Budget Change</b> · <code>${escapeHTML(eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Current Budget", value: formatINR(currentCap) },
      { label: "Adjustment", value: `${sign}${formatINR(delta)}` },
      "---",
      { label: "New Budget", value: formatINR(newCap) },
    ]),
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
    `<b>${escapeHTML(formatINR(params.newCap))}</b>  <i>${sign}${escapeHTML(formatINR(params.deltaPaise))} (${escapeHTML(params.eventTag)})</i>`,
    ``,
    swissTable([
      { label: "Previous", value: formatINR(params.prevCap) },
      { label: "Current", value: formatINR(params.newCap) },
    ]),
  ].join("\n");
}

// ==========================================
// Group 6: Event Onboarding, Event Status & Settlement Cards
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
    `<b>${escapeHTML(params.tag)}</b> · Event Active`,
    `<i>${voiceLine(params.tone, "topic_created")}</i>`,
    ``,
    swissTable([
      { label: "Event Manager", value: params.custodianName },
      { label: "Event Members", value: String(params.memberNames.length) },
      { label: "Target Budget", value: budgetText },
    ]),
    `<i>Add members: /member add Jo, Viz · Log: 1200 dinner · 600 snacks pool</i>`,
  ].join("\n");
}

export function renderPoolStatusCard(summary: PoolSummary): string {
  const budgetRatio = summary.targetBudget > 0 ? summary.totalSpent / summary.targetBudget : 0;
  const poolRatio = summary.totalDeposited > 0 ? summary.kittySpent / summary.totalDeposited : 0;
  const budgetPct = summary.targetBudget > 0 ? `${(budgetRatio * 100).toFixed(1)}%` : "0.0%";
  const poolPct = summary.totalDeposited > 0 ? `${(poolRatio * 100).toFixed(1)}%` : "0.0%";

  const spendLine =
    summary.targetBudget > 0
      ? `<b>${escapeHTML(formatINR(summary.totalSpent))}</b>  <i>of ${escapeHTML(formatINR(summary.targetBudget))} budget</i>`
      : `<b>${escapeHTML(formatINR(summary.totalSpent))}</b>  <i>total spent</i>`;

  const meterLines: string[] = [];
  if (summary.targetBudget > 0) {
    meterLines.push(`<code>${progressBar(budgetRatio)}</code>  ${budgetPct}`);
  }

  const poolTable = swissTable([
    { label: "Pool Collected", value: formatINR(summary.totalDeposited) },
    { label: "Pool Spent", value: formatINR(summary.kittySpent) },
    "---",
    { label: "UPI Pool Left", value: formatINR(summary.upiLeft) },
    { label: "Cash in Hand", value: formatINR(summary.cashLeft) },
    { label: "Total Pool Left", value: formatINR(summary.remainingLiquidity) },
  ]);

  const lines = [
    `<b>Event Status</b> · <code>${escapeHTML(summary.tag)}</code>`,
    `<i>Event Manager: ${escapeHTML(summary.custodianName)} · ${pluralize(summary.memberNames.length, "Event Member", "Event Members")}</i>`,
    ``,
    spendLine,
    ...meterLines,
    ``,
    poolTable,
  ];

  if (summary.totalDeposited > 0) {
    lines.push(`Pool Used  <code>${progressBar(poolRatio)}</code>  ${poolPct}`);
  }

  lines.push(`<i>Updated ${escapeHTML(formatISTTimeOnly())}</i>`);
  return lines.join("\n");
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

  const focalHeadline =
    params.transfers.length === 0
      ? `<b>All Settled</b>  <i>${escapeHTML(formatINR(params.totalSpendPaise))} total spend</i>`
      : `<b>${pluralize(params.transfers.length, "Pending Transfer", "Pending Transfers")}</b>  <i>${escapeHTML(formatINR(params.totalSpendPaise))} spend</i>`;

  const quoteTag = params.transfers.length > 6 ? "<blockquote expandable>" : "<blockquote>";

  const transferSection =
    params.transfers.length > 0
      ? [
          ``,
          `<b>Pending Transfers</b>`,
          `${quoteTag}${params.transfers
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
    ``,
    focalHeadline,
    `<i>${pluralize(params.memberLabels.length, "Event Member", "Event Members")} · Rounding Dust: ${escapeHTML(dustText)}</i>`,
    ...transferSection,
    ``,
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
      `<b>All Settled</b>`,
      `<i>No pending transfers remain for this event.</i>`,
    ].join("\n");
  }

  const pageSuffix = params.totalPages > 1 ? `  <i>Page ${params.page} of ${params.totalPages}</i>` : "";

  return [
    `<b>Pending Settlements</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    ``,
    `<b>${pluralize(params.totalCount, "Transfer", "Transfers")}</b>${pageSuffix}`,
    `<i>Select a transfer below to view details, mark paid, or mute.</i>`,
  ].join("\n");
}

export function renderIndividualSettlementCard(
  settlement: SettlementRecord,
  debtorNet?: ParticipantNet
): string {
  const muteSuffix = settlement.is_muted ? ` · <i>Muted</i>` : "";

  const breakdownRows: SwissTableRow[] = debtorNet
    ? [
        { label: "Out of Pocket", value: formatINR(debtorNet.paidOutOfPocket) },
        { label: "Pool Deposited", value: formatINR(debtorNet.kittyDeposited) },
        { label: "Pool Held (Net)", value: formatINR(debtorNet.kittyHeldNet) },
        { label: "Event Share", value: `-${formatINR(debtorNet.totalShare)}` },
        { label: "Settled So Far", value: formatINR(debtorNet.settledDelta) },
        "---",
        { label: "Net Balance", value: formatINR(debtorNet.balance) },
      ]
    : [{ label: "Event", value: settlement.event_tag }];

  return [
    `<b>Settlement</b> · <code>${escapeHTML(settlement.id)}</code>${muteSuffix}`,
    ``,
    `<b>${escapeHTML(formatINR(settlement.amount_paise))}</b>`,
    `<code>${escapeHTML(settlement.from_label)}</code> → <code>${escapeHTML(settlement.to_label)}</code>  <i>(${escapeHTML(settlement.event_tag)})</i>`,
    ``,
    swissTable(breakdownRows),
  ].join("\n");
}

export function renderSplitDetailClearedCard(
  settlement: SettlementRecord,
  markedByLabel: string,
  remainingOpenCount?: number
): string {
  const lines = [
    `<b>Settlement Cleared</b> · <code>${escapeHTML(settlement.id)}</code>`,
    ``,
    `<s><b>${escapeHTML(formatINR(settlement.amount_paise))}</b> · ${escapeHTML(settlement.from_label)} → ${escapeHTML(settlement.to_label)}</s>`,
    ``,
    swissTable([
      { label: "Event", value: settlement.event_tag },
      { label: "Marked Paid", value: markedByLabel },
      { label: "Cleared At", value: formatISTNow() },
    ]),
  ];

  if (typeof remainingOpenCount === "number") {
    lines.push(
      remainingOpenCount === 0
        ? `<i>Event fully settled — zero transfers remaining.</i>`
        : `<i>${pluralize(remainingOpenCount, "transfer", "transfers")} remaining.</i>`
    );
  }

  return lines.join("\n");
}

// ==========================================
// Group 7: Event Group Mirroring
// ==========================================
export function renderMirrorPairingCard(params: {
  eventTag: string;
  token: string;
  mode: MirrorMode;
}): string {
  const modeLabel = params.mode === "COLLAB" ? "Collab" : "Read-Only";
  const modeNote =
    params.mode === "COLLAB"
      ? `Event members submit via /add or receipt replies; Event Manager verifies.`
      : `Event members view live updates; only the Event Manager logs.`;

  return [
    `<b>Link Event Group</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Mode", value: modeLabel },
      { label: "Pairing Code", value: params.token },
      { label: "Expires", value: "120 seconds" },
    ]),
    `<i>${modeNote}</i>`,
    `<i>Tap Select Event Group below, or send /mirror ${escapeHTML(params.token)} inside the Event Group.</i>`,
  ].join("\n");
}

export function renderMirrorActiveCard(eventTag: string, mirror: EventMirrorRecord): string {
  const modeLabel = mirror.mode === "COLLAB" ? "Collab" : "Read-Only";
  return [
    `<b>Event Group Connected</b> · <code>${escapeHTML(eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Event Group", value: mirror.mirror_title },
      { label: "Chat ID", value: mirror.mirror_chat_id },
      { label: "Mode", value: modeLabel },
      { label: "Status", value: "Live" },
    ]),
  ].join("\n");
}

export function renderMirrorTestCard(eventTag: string, mirror: EventMirrorRecord): string {
  const modeLabel = mirror.mode === "COLLAB" ? "Collab" : "Read-Only";
  return [
    `<b>Wayfare Connection Test</b> · <code>${escapeHTML(eventTag)}</code>`,
    ``,
    swissTable([
      { label: "Status", value: "Connected & Ready" },
      { label: "Mode", value: modeLabel },
      { label: "Checked At", value: formatISTTimeOnly() },
    ]),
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
    `Event member submissions paused. Live updates and balances continue mirroring here.`,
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
    ``,
    swissTable([
      { label: "Amount", value: formatINR(params.amountPaise) },
      { label: "Item", value: params.description },
      { label: "Event", value: params.eventTag },
    ]),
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
    ``,
    swissTable([
      { label: "Amount", value: formatINR(params.amountPaise) },
      { label: "Item", value: params.description },
      { label: "Scope", value: params.scope },
      { label: "Paid By", value: params.payerLabel },
      { label: "Archived", value: formatISTNow() },
    ]),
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
      swissTable([
        { label: "Volume", value: formatINR(stats.txTotalPaise) },
        { label: "Recovery", value: "Impossible" },
      ]),
      `<b>This action cannot be undone.</b>`,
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
    swissTable([
      { label: "Volume", value: formatINR(stats.txTotalPaise) },
      { label: "Recovery", value: "Reversible Anytime" },
    ]),
    `Archived records can be restored at any time. Any linked Event Group will also be disconnected.`,
    `<i>Expires in 60 Seconds</i>`,
  ].join("\n");
}

export function renderWipedEventCard(eventTag: string): string {
  return [
    `<b>Event Archived</b> · <code>${escapeHTML(eventTag)}</code>`,
    `<i>Hidden from active ledgers and recoverable anytime.</i>`,
  ].join("\n");
}

export function renderToneSettingsCard(activeTone: Tone, notice?: string): string {
  const lines = [
    `<b>Voice Settings</b> · <code>${activeTone}</code>`,
    ``,
    `<i>Applies only to conversational replies, nudges, and confirmations. Financial slips, dashboards, and reports always stay neutral.</i>`,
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
    ``,
    `<b>${escapeHTML(formatINR(params.amountPaise))}</b>`,
    `<code>${escapeHTML(params.debtorLabel)}</code> → <code>${escapeHTML(params.creditorLabel)}</code>`,
    ``,
    swissTable([
      { label: "Age", value: ageText },
      { label: "Ref", value: params.settlementId },
    ]),
  ].join("\n");
}

export function renderManualReminderCard(params: {
  title: string;
  amountPaise: number;
}): string {
  const lines = [`<b>Reminder</b>`, ``, escapeHTML(params.title)];
  if (params.amountPaise > 0) {
    lines.push(``, swissTable([{ label: "Amount", value: formatINR(params.amountPaise) }]));
  }
  return lines.join("\n");
}

export function renderLowKittyAlertCard(summary: PoolSummary): string {
  const ratio = summary.totalDeposited > 0 ? summary.kittySpent / summary.totalDeposited : 1;
  const pct = (ratio * 100).toFixed(0);
  return [
    `<b>Low Pool Alert</b> · <code>${escapeHTML(summary.tag)}</code>`,
    ``,
    `<b>${pct}% Pool Used</b>`,
    `<code>${progressBar(ratio)}</code>  ${pct}%`,
    ``,
    swissTable([
      { label: "Deposited", value: formatINR(summary.totalDeposited) },
      { label: "Pool Spent", value: formatINR(summary.kittySpent) },
      "---",
      { label: "UPI Pool Left", value: formatINR(summary.upiLeft) },
      { label: "Cash in Hand", value: formatINR(summary.cashLeft) },
    ]),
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
  const summaryRows: SwissTableRow[] = [];
  if (params.pocketPaise > 0) {
    summaryRows.push({ label: "Monthly Pocket", value: formatINR(params.pocketPaise) });
  }
  summaryRows.push(
    { label: "Personal Spend", value: formatINR(params.personalPaise) },
    { label: "Event Shares", value: formatINR(params.eventSharePaise) },
    "---",
    { label: "Total Burn", value: formatINR(total) }
  );
  if (params.pocketPaise > 0) {
    const saved = params.pocketPaise - total;
    const savedPct = ((saved / params.pocketPaise) * 100).toFixed(1);
    summaryRows.push({ label: `Net Saved (${savedPct}%)`, value: formatINR(saved) });
  }

  const lines: string[] = [
    `<b>Monthly Digest</b> · <code>${escapeHTML(formatYearMonthShort(params.yearMonth))}</code>`,
    ``,
    `<b>${escapeHTML(formatINR(total))}</b>  <i>total burn (${params.txCount} tx)</i>`,
    ``,
    swissTable(summaryRows),
  ];

  if (params.categories.length > 0) {
    const catTable = swissCategoryTable(
      params.categories.slice(0, 5).map((c) => ({
        category: c.category,
        pct: sharePercent(c.total_paise, total),
        amount: formatINR(c.total_paise),
      }))
    );
    lines.push(``, `<b>Top Categories</b>`, catTable);
  }

  lines.push(``, `<b>Audit Note</b>`, `<blockquote><i>${escapeHTML(params.aiAudit)}</i></blockquote>`);
  return lines.join("\n");
}

export function renderAuditLine(action: string, actorLabel: string, details: string): string {
  return `<code>${escapeHTML(formatISTNow())}</code> · <code>${escapeHTML(action)}</code> · <code>${escapeHTML(actorLabel)}</code> ${escapeHTML(details)}`;
}
