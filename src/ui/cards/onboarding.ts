import { formatINR } from "../../domain/money";
import { escapeHTML, formatYearMonthShort, swissTable, SwissTableRow } from "../html";

export function renderStartCard(configured: boolean): string {
  if (configured) {
    return [
      `<b>Wayfare</b> · Active`,
      ``,
      `Personal expense ledger &amp; event accountant.`,
      ``,
      `• Tap <b>+ Record Expense</b>, send just an amount (<code>450</code>), or log in one line (<code>240 shawarma cash</code>).`,
      `• Create any <code>#Topic</code> in your Supergroup for an event, or run <code>/events</code>.`,
      `• Run <code>/dashboard</code> anytime to refresh &amp; pin your live ledger at the top.`,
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

export function renderCommandSyntaxCard(params: {
  command: string;
  title: string;
  syntax: string;
  examples: string[];
  note?: string;
}): string {
  const exampleLines = params.examples.map((ex) => `• <code>${escapeHTML(ex)}</code>`);
  return [
    `<b>Entry Guide</b> · <code>${escapeHTML(params.command)}</code>`,
    ``,
    `<b>${escapeHTML(params.title)}</b>`,
    `<code>${escapeHTML(params.syntax)}</code>`,
    ``,
    `<b>Tap to Copy</b>`,
    ...exampleLines,
    ``,
    `<i>${escapeHTML(params.note ?? "Tap any example above to copy, adjust values, and send.")}</i>`,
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
    `<i>Grant missing permissions in Group Settings and tap Re-check Setup.</i>`,
  ].join("\n");
}

export function renderConfigReadyCard(chatTitle: string, commandsSynced = true): string {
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
    ]),
    `<i>Add balance with /addbal 5000, set pocket with /pocket 25000, or open /config anytime.</i>`,
  ].join("\n");
}

export function renderConfigPanelCard(params: {
  chatTitle: string;
  chatId: string;
  topicsReadyCount: number;
  dashboardPinned: boolean;
  dmDashboardPinned?: boolean;
  remindersOn: boolean;
  notice?: string;
}): string {
  const rows: SwissTableRow[] = [
    { label: "Topics", value: `${params.topicsReadyCount} / 5 Ready` },
    { label: "Dashboard", value: params.dashboardPinned ? "Pinned" : "Not Pinned" },
  ];
  if (params.dmDashboardPinned !== undefined) {
    rows.push({ label: "DM Pin", value: params.dmDashboardPinned ? "Pinned" : "Not Pinned" });
  }
  rows.push({ label: "Split Nudges", value: params.remindersOn ? "ON" : "OFF" });

  const lines: string[] = [
    `<b>Linked Chat Config</b> · <code>${escapeHTML(params.chatTitle)}</code>`,
    `<i>Chat ID: ${escapeHTML(params.chatId)}</i>`,
    ``,
    swissTable(rows),
  ];
  if (params.notice) {
    lines.push(``, `<i>${escapeHTML(params.notice)}</i>`);
  }
  return lines.join("\n");
}

export function renderConfigRelinkCard(currentChatTitle: string, currentChatId: string): string {
  return [
    `<b>Relink Workspace Chat</b>`,
    ``,
    swissTable([
      { label: "Current Chat", value: currentChatTitle },
      { label: "Chat ID", value: currentChatId },
    ]),
    `1. Create or open a private Supergroup with <b>Topics</b> enabled.`,
    `2. Add this bot as Admin with <b>Manage Topics</b>, <b>Delete Messages</b>, and <b>Pin Messages</b>.`,
    `3. Run <code>/config</code> inside that Supergroup, or send <code>/config -100xxxxxxxxxx</code> here.`,
    ``,
    `<i>Existing ledger records remain safely stored in your database.</i>`,
  ].join("\n");
}

export function renderHelpQuickCard(): string {
  return [
    `<b>Wayfare</b> · <code>Quick Start</code>`,
    `<i>Tap + Record Expense, send an amount (450), or log in one line.</i>`,
    ``,
    `<b>1. Guided or Fast Spend</b> <i>(DM, Personal, or #Event)</i>`,
    `• <code>/add</code> or <code>450</code> → guided Amount → Purpose → Method`,
    `• <code>450 petrol</code> · <code>2 shawarma 240 cash</code> · <code>yesterday 300 cab</code>`,
    ``,
    `<b>2. Balance, Pocket &amp; Budgets</b>`,
    `• <code>/addbal 5000 salary upi</code> · <code>/pocket +5000</code>`,
    `• <code>/pocket 25000</code> · <code>/budget 18000</code> · <code>/budget food 6000</code>`,
    ``,
    `<b>3. Money Lent &amp; IOUs</b>`,
    `• <code>/lent Jo 1500 flight tickets</code>`,
    `• <code>/owed</code> · <code>/repaid Jo 500</code>`,
    ``,
    `<b>4. Shared Events &amp; Dashboards</b>`,
    `• <code>/dashboard</code> — Refresh &amp; pin live dashboard in current chat`,
    `• <code>/events</code> · <code>/members</code> · <code>/deposit</code> · <code>/pool</code> · <code>/settle</code>`,
    ``,
    `<i>Tap Expand Full Command Guide below for all commands and exact syntaxes.</i>`,
  ].join("\n");
}

export function renderHelpCard(): string {
  return [
    `<b>Wayfare</b> · <code>Full Command Guide</code>`,
    `<i>Legend: &lt;required&gt; · [optional] · Reply to any slip with a photo/PDF to attach a receipt.</i>`,
    ``,
    `<b>Personal Ledger &amp; Exports</b>`,
    `• <code>/add</code> or <code>450</code> — Guided Amount → Purpose → Method flow`,
    `• <code>2 shawarma 240</code> · <code>1.5k shoes upi</code> · <code>yesterday 400 cab</code> · <code>20 nov 500 cab</code>`,
    `• <code>/dashboard</code> — Refresh &amp; pin live dashboard in current chat or topic`,
    `• <code>/today</code> · <code>/month</code> · <code>/recent</code> — Daily, monthly &amp; recent personal spend`,
    `• <code>/export [YYYY-MM]</code> — Download monthly CSV (or event CSV in <code>#Event</code>)`,
    ``,
    `<b>Balance, Pocket &amp; Budgets</b>`,
    `• <code>/addbal &lt;amt&gt; [note] [upi|cash|card]</code> — Log a balance top-up / credit`,
    `• <code>/pocket &lt;amt|+amt|-amt&gt;</code> — Set or adjust monthly pocket (e.g. <code>/pocket +5000</code>)`,
    `• <code>/budget &lt;amt&gt;</code> · <code>/budget &lt;cat&gt; &lt;amt&gt;</code> — Monthly or category budget`,
    `• <code>/budget &lt;amt|+delta|-delta&gt;</code> — Set or adjust event budget (in <code>#Event</code>)`,
    ``,
    `<b>Money Lent &amp; IOUs</b> <i>(Separate from monthly spend)</i>`,
    `• <code>/lent &lt;person&gt; &lt;amt&gt; [reason] [cash|upi|card]</code> — Record money owed to you`,
    `• <code>/owed [person]</code> — Open receivables summary &amp; one-tap repayment picker`,
    `• <code>/repaid &lt;person|IOU-ID&gt; &lt;amt|all&gt;</code> — Log partial FIFO or full repayment`,
    ``,
    `<b>Events &amp; Members</b> <i>(inside any #Event topic, e.g. #Goa2026)</i>`,
    `• <code>/events</code> — List active events and open any live pool`,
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
    `• <code>/add [expense]</code> — Guided or instant submission in Event Group`,
    `• Event Group commands: <code>/dashboard</code> · <code>/pool</code> · <code>/status</code> · <code>/settle</code> · <code>/report</code>`,
    ``,
    `<b>Workspace, Reminders &amp; Safety</b>`,
    `• <code>/start</code> · <code>/help</code> · <code>/config [supergroup_id]</code> — Status, guide &amp; linked chat settings`,
    `• <code>/remind [amt] &lt;note&gt;</code> · <code>/reminders [on|off]</code> — Manual &amp; split nudges`,
    `• <code>/restore &lt;ID&gt;</code> — Restore undone <code>TX-</code>, <code>BAL-</code>, <code>DEP-</code>, <code>SWP-</code>, <code>ADJ-</code>, or <code>IOU-</code>`,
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
