import { formatINR } from "../../domain/money";
import { Tone } from "../../types/domain";
import { escapeHTML, formatYearMonthShort, swissTable, SwissTableRow } from "../html";

export function renderStartCard(configured: boolean): string {
  if (configured) {
    return [
      `<b>Wayfare</b> · Active`,
      ``,
      `Personal expense ledger &amp; event accountant.`,
      ``,
      `• Log daily spends in <b>Personal</b> or directly in DM.`,
      `• Create any <code>#Topic</code> in your Supergroup to start an event.`,
      `• Use the menu below or run <code>/menu</code> and <code>/help</code> anytime.`,
    ].join("\n");
  }

  return [
    `<b>Wayfare</b> · Setup`,
    ``,
    `Personal expense ledger &amp; event accountant.`,
    ``,
    `1. Create a private Supergroup and enable <b>Topics</b>.`,
    `2. Add this bot as Admin with <b>Manage Topics</b>, <b>Delete Messages</b>, and <b>Pin Messages</b>.`,
    `3. Run <code>/config</code> inside that group (or send <code>/config -100xxxxxxxxxx</code> here).`,
    ``,
    `<i>Locked exclusively to your Event Manager account.</i>`,
  ].join("\n");
}

export function renderMainMenuCard(params: {
  yearMonth: string;
  monthSpentPaise: number;
  effectiveBudgetPaise: number;
  owedPaise: number;
  owedOpenCount: number;
  activeEventsCount: number;
  tone: Tone;
  remindersOn: boolean;
  configured: boolean;
}): string {
  const ymLabel = formatYearMonthShort(params.yearMonth);
  const heroLine =
    params.effectiveBudgetPaise > 0
      ? `<b>${escapeHTML(formatINR(params.monthSpentPaise))}</b>  <i>of ${escapeHTML(formatINR(params.effectiveBudgetPaise))} (${escapeHTML(ymLabel)})</i>`
      : `<b>${escapeHTML(formatINR(params.monthSpentPaise))}</b>  <i>spent in ${escapeHTML(ymLabel)}</i>`;

  const rows: SwissTableRow[] = [
    {
      label: params.owedOpenCount > 0 ? `Owed to You (${params.owedOpenCount})` : "Owed to You",
      value: params.owedPaise > 0 ? formatINR(params.owedPaise) : "Clear",
    },
    { label: "Active Events", value: String(params.activeEventsCount) },
    "---",
    { label: "Workspace", value: params.configured ? "Ready" : "Setup Needed" },
    { label: "Voice · Nudges", value: `${params.tone} · ${params.remindersOn ? "ON" : "OFF"}` },
  ];

  return [
    `<b>Wayfare</b> · <code>Main Menu</code>`,
    ``,
    heroLine,
    ``,
    swissTable(rows),
    `<i>Type any expense directly (e.g. 240 shawarma cash) or pick a menu below.</i>`,
  ].join("\n");
}

export function renderSettingsHubCard(params: {
  configured: boolean;
  tone: Tone;
  remindersOn: boolean;
  pocketPaise: number;
  spendCapPaise: number;
  yearMonth: string;
  notice?: string;
}): string {
  const rows: SwissTableRow[] = [
    { label: "Workspace", value: params.configured ? "Ready" : "Not Linked" },
    { label: "Voice Tone", value: params.tone },
    { label: "Split Nudges", value: params.remindersOn ? "ON" : "OFF" },
    "---",
    {
      label: "Monthly Pocket",
      value: params.pocketPaise > 0 ? formatINR(params.pocketPaise) : "Not set",
    },
    {
      label: "Spend Budget",
      value: params.spendCapPaise > 0 ? formatINR(params.spendCapPaise) : "Not set",
    },
  ];

  const lines = [
    `<b>Settings &amp; Setup</b> · <code>${escapeHTML(formatYearMonthShort(params.yearMonth))}</code>`,
    ``,
    swissTable(rows),
  ];
  if (params.notice) {
    lines.push(`<i>${escapeHTML(params.notice)}</i>`);
  }
  lines.push(`<i>Adjust preferences below or set budgets with /pocket and /budget.</i>`);
  return lines.join("\n");
}

export function renderSetupGuideCard(configured: boolean): string {
  return [
    `<b>Workspace Setup</b> · <code>${configured ? "Ready" : "Action Needed"}</code>`,
    ``,
    `1. Create a private Supergroup and enable <b>Topics</b>.`,
    `2. Add this bot as Admin with <b>Manage Topics</b>, <b>Delete Messages</b>, and <b>Pin Messages</b>.`,
    `3. Send <code>/config</code> inside that Supergroup (or <code>/config -100xxxxxxxxxx</code> in DM).`,
    `4. Drop spends in <b>Personal</b>, or open any <code>#Event</code> topic for shared ledgers.`,
    ``,
    `<i>Run /config anytime to repair missing topics or re-pin your Monthly Dashboard.</i>`,
  ].join("\n");
}

export function renderBudgetUndoneCard(params: {
  yearMonth: string;
  label: string;
  restoredValue: string;
}): string {
  return [
    `<b>Budget Change Undone</b> · <code>${escapeHTML(formatYearMonthShort(params.yearMonth))}</code>`,
    ``,
    swissTable([
      { label: params.label, value: params.restoredValue },
      { label: "Dashboard", value: "Updated" },
    ]),
    `<i>Previous budget value has been restored.</i>`,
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

export function renderConfigReadyCard(chatTitle: string, tone: Tone, commandsSynced = true): string {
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
      { label: "Command Menu", value: commandsSynced ? "Synced" : "Pending" },
      { label: "Voice Tone", value: tone },
    ]),
    `<i>Set your monthly pocket with /pocket 25000 or log in Personal (e.g. 2 shawarma 240).</i>`,
  ].join("\n");
}

export function renderHelpQuickCard(): string {
  return [
    `<b>Wayfare</b> · <code>Quick Start</code>`,
    `<i>Syntax legend: &lt;required&gt; · [optional]</i>`,
    ``,
    `<b>1. Log Personal Spend</b> <i>(Personal topic or DM)</i>`,
    `• <code>450 petrol</code> · <code>2 shawarma 240 cash</code> · <code>yesterday 300 cab</code>`,
    `• <code>/today</code> · <code>/month</code> · <code>/export</code>`,
    ``,
    `<b>2. Track Money Lent &amp; IOUs</b>`,
    `• <code>/lent &lt;person&gt; &lt;amt&gt; [reason] [cash|upi]</code>`,
    `• <code>/owed [person]</code> · <code>/repaid &lt;person|ID&gt; &lt;amt|all&gt;</code>`,
    ``,
    `<b>3. Set Pocket &amp; Budgets</b>`,
    `• <code>/pocket &lt;amt&gt;</code> · <code>/budget &lt;amt&gt;</code> · <code>/budget &lt;cat&gt; &lt;amt&gt;</code>`,
    ``,
    `<b>4. Run Shared Events</b> <i>(inside any #Event topic)</i>`,
    `• <code>1200 dinner</code> · <code>by:jo 500 fuel</code> · <code>600 snacks pool cash</code>`,
    `• <code>/members</code> · <code>/deposit</code> · <code>/pool</code> · <code>/settle</code> · <code>/mirror</code>`,
    ``,
    `<i>Tap Expand Full Command Guide below for all commands and exact syntaxes.</i>`,
  ].join("\n");
}

export function renderHelpCard(): string {
  return [
    `<b>Wayfare</b> · <code>Full Command Guide</code>`,
    `<i>Syntax: &lt;required&gt; · [optional] · Reply to any slip with a photo/PDF for receipts.</i>`,
    ``,
    `<b>Navigation &amp; Personal Ledger</b>`,
    `• <code>/menu</code> · <code>/start</code> — Open live Main Menu hub`,
    `• <code>2 shawarma 240</code> · <code>1.5k shoes upi</code> · <code>yesterday 400 cab</code> · <code>20 nov 500 cab</code>`,
    `• <code>/today</code> · <code>/month</code> · <code>/recent</code> — Daily, monthly &amp; recent personal spend`,
    `• <code>/export [YYYY-MM]</code> — Download monthly CSV (or event CSV in <code>#Event</code>)`,
    ``,
    `<b>Money Lent &amp; IOUs</b> <i>(Separate from monthly spend)</i>`,
    `• <code>/lent &lt;person&gt; &lt;amt&gt; [reason] [cash|upi|card]</code> — Record money owed to you`,
    `• <code>/owed [person]</code> — Open receivables summary &amp; one-tap repayment picker`,
    `• <code>/repaid &lt;person|IOU-ID&gt; &lt;amt|all&gt;</code> — Log partial FIFO or full repayment`,
    ``,
    `<b>Pocket &amp; Budgets</b>`,
    `• <code>/pocket &lt;amt&gt;</code> — Set monthly pocket / income (e.g. <code>/pocket 25000</code>)`,
    `• <code>/budget &lt;amt&gt;</code> · <code>/budget &lt;cat&gt; &lt;amt&gt;</code> — Monthly or category budget`,
    `• <code>/budget &lt;amt|+delta|-delta&gt;</code> — Set or adjust event budget (in <code>#Event</code>)`,
    ``,
    `<b>Events &amp; Members</b> <i>(inside any #Event topic, e.g. #Goa2026)</i>`,
    `• <code>1200 dinner</code> · <code>by:jo 500 fuel</code> · <code>600 snacks pool cash</code>`,
    `• <code>900 cab @jo @viz</code> · <code>900 cab only:@jo @viz</code>`,
    `• <code>/members</code> — Active Ledger &amp; Unmapped Group Members panel`,
    `• <code>/member add &lt;name|@user|id&gt;</code> — Add virtual or Telegram-linked members`,
    `• <code>/member remove &lt;alias&gt;</code> · <code>/member merge &lt;alias&gt; &lt;@user/id&gt;</code>`,
    ``,
    `<b>Event Pool, Settlements &amp; Reports</b> <i>(inside #Event)</i>`,
    `• <code>/deposit [member] &lt;amt&gt; [cash|upi]</code> — Record pool deposit`,
    `• <code>/pool</code> · <code>/status</code> — Event status, budget meter &amp; UPI/Cash pool`,
    `• <code>/pool atm &lt;amt&gt;</code> · <code>/pool bank &lt;amt&gt;</code> · <code>/pool swap &lt;amt&gt; &lt;from&gt; &lt;to&gt;</code>`,
    `• <code>/settle</code> · <code>/report</code> — Settlements picker &amp; tap-to-copy Event Summary`,
    ``,
    `<b>Event Group Mirroring</b>`,
    `• <code>/mirror [collab]</code> · <code>/mirror &lt;group_id&gt; [collab]</code> — Link or manage Event Group`,
    `• <code>/add &lt;expense&gt;</code> — Member submission in Collab Event Group`,
    `• Event Group commands: <code>/pool</code> · <code>/status</code> · <code>/settle</code> · <code>/report</code>`,
    ``,
    `<b>Settings, Reminders &amp; Safety</b>`,
    `• <code>/settings</code> · <code>/tone [minimal|bold|genz]</code> — Interactive preferences &amp; voice`,
    `• <code>/config [supergroup_id]</code> · <code>/help</code> — Workspace setup &amp; command guide`,
    `• <code>/remind [amt] &lt;note&gt;</code> · <code>/reminders [on|off]</code> — Manual &amp; split nudges`,
    `• <code>/restore &lt;ID&gt;</code> — Restore undone <code>TX-</code>, <code>DEP-</code>, <code>SWP-</code>, <code>ADJ-</code>, or <code>IOU-</code>`,
    `• <code>/wipe</code> · <code>/hardwipe &lt;#Tag&gt;</code> — Archive or permanently purge an event`,
  ].join("\n");
}

export function renderCsvExportCaption(params: {
  label: string;
  rowCount: number;
  rowUnit: string;
  totalPaise: number;
  scope?: string;
}): string {
  const rows: SwissTableRow[] = [];
  if (params.scope) {
    rows.push({ label: "Scope", value: params.scope });
  }
  rows.push(
    { label: "Rows", value: `${params.rowCount} ${params.rowUnit}` },
    { label: "Total", value: formatINR(params.totalPaise) }
  );
  return [
    `<b>Export Ready</b> · <code>${escapeHTML(params.label)}</code>`,
    ``,
    swissTable(rows),
  ].join("\n");
}
