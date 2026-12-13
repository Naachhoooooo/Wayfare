import { formatINR } from "../../domain/money";
import { ReminderCadenceHours } from "../../types/domain";
import { escapeHTML, formatCadenceLabel, formatYearMonthShort, swissTable, SwissTableRow } from "../html";

export function renderStartCard(configured: boolean): string {
  if (configured) {
    return [
      `<b>🍀 Wayfare</b> · Active`,
      ``,
      `Personal expense ledger, long-term ledgers &amp; event accountant.`,
      ``,
      `• <b>Quick Spend:</b> Send <code>shawarma 200</code>, <code>450 petrol</code>, bare <code>450</code>, or tap <b>➕ Record Expense</b>.`,
      `• <b>Long-Term Ledgers:</b> Run <code>/ledger</code> for ongoing logs like Doctor or Advocate.`,
      `• <b>Live Dashboard:</b> Run <code>/dashboard</code> anytime to refresh &amp; pin your live progress meter.`,
    ].join("\n");
  }

  return [
    `<b>🍀 Wayfare</b> · Setup`,
    ``,
    `Personal expense ledger, long-term ledgers &amp; event accountant.`,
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
    `<b>❓ Entry Guide</b> · <code>${escapeHTML(params.command)}</code>`,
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
    `<b>♻️ Budget Change Undone</b> · <code>${escapeHTML(formatYearMonthShort(params.yearMonth))}</code>`,
    ``,
    swissTable([
      { label: params.label, value: params.restoredValue },
      { label: "Dashboard", value: "Updated" },
    ]),
    ``,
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
    `<b>⚙️ Setup Incomplete</b> · <code>${escapeHTML(chatTitle)}</code>`,
    `<i>Chat ID: ${escapeHTML(chatId)}</i>`,
    ``,
    swissTable([
      { label: "Forum Topics", value: mark(checks.isForum) },
      { label: "Bot is Admin", value: mark(checks.isAdmin) },
      { label: "Manage Topics", value: mark(checks.canManageTopics) },
      { label: "Delete Messages", value: mark(checks.canDeleteMessages) },
      { label: "Pin Messages", value: mark(checks.canPinMessages) },
    ]),
    ``,
    `<i>Grant missing permissions in Group Settings and tap Re-check Setup.</i>`,
  ].join("\n");
}

export function renderConfigReadyCard(chatTitle: string): string {
  return [
    `<b>⚙️ Workspace Ready</b> · <code>${escapeHTML(chatTitle)}</code>`,
    ``,
    swissTable([
      { label: "Dashboard", value: "Pinned" },
      { label: "Personal", value: "Default UPI" },
      { label: "Receipts", value: "Photo & PDF" },
      { label: "Audit Log", value: "Active" },
      { label: "Reminders", value: "Active" },
    ]),
    ``,
    `<i>Set balances with /pocket 25000, set budget with /budget 18000, or open /config anytime.</i>`,
  ].join("\n");
}

export function renderConfigPanelCard(params: {
  chatTitle: string;
  chatId: string;
  topicsReadyCount: number;
  dashboardPinned: boolean;
  dmDashboardPinned?: boolean;
  remindersOn: boolean;
  iouRemindersOn?: boolean;
  cadenceHours?: ReminderCadenceHours;
  notice?: string;
}): string {
  const pinSummary =
    params.dashboardPinned && params.dmDashboardPinned
      ? "Supergroup & DM Pinned"
      : params.dashboardPinned
        ? "Supergroup Pinned"
        : params.dmDashboardPinned
          ? "DM Pinned"
          : "Not Pinned";

  const cadence = params.cadenceHours ?? 72;
  const iouOn = params.iouRemindersOn ?? true;
  const alertSummary = `Splits ${params.remindersOn ? "ON" : "OFF"} · IOUs ${iouOn ? "ON" : "OFF"}`;

  const rows: SwissTableRow[] = [
    { label: "Topics", value: `${params.topicsReadyCount} / 5 Ready` },
    { label: "Dashboards", value: pinSummary },
    "---",
    { label: "Reminders", value: formatCadenceLabel(cadence) },
    { label: "Alerts", value: alertSummary },
  ];

  const lines: string[] = [
    `<b>⚙️ Settings</b> · <code>${escapeHTML(params.chatTitle)}</code>`,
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
    `<b>⚙️ Relink Workspace Chat</b>`,
    ``,
    swissTable([
      { label: "Current Chat", value: currentChatTitle },
      { label: "Chat ID", value: currentChatId },
    ]),
    ``,
    `1. Create or open a private Supergroup with <b>Topics</b> enabled.`,
    `2. Add this bot as Admin with <b>Manage Topics</b>, <b>Delete Messages</b>, and <b>Pin Messages</b>.`,
    `3. Run <code>/config</code> inside that Supergroup, or send <code>/config -100xxxxxxxxxx</code> here.`,
    ``,
    `<i>Existing ledger records remain safely stored in your database.</i>`,
  ].join("\n");
}

export function renderHelpQuickCard(): string {
  return [
    `<b>❓ Command Guide</b> · <code>Quick Start</code>`,
    `<i>Send an expense directly, send just an amount (450), or tap ➕ Record Expense.</i>`,
    ``,
    `<b>➕ Fast or Guided Spend</b> <i>(DM, Personal, #Ledger, or #Event)</i>`,
    `• <code>shawarma 200</code> · <code>450 petrol</code> · <code>2 shawarma 240 cash</code>`,
    `• <code>/add</code> or <code>450</code> → Amount → Purpose → Payment Method`,
    ``,
    `<b>📒 Long-Term Ledgers</b> <i>(Doctor, Advocate, Home…)</i>`,
    `• <code>/ledger</code> — View all ongoing lifetime ledgers`,
    `• <code>/ledger new Doctor</code> · <code>/ledger Doctor 1500 consultation</code>`,
    ``,
    `<b>💰 Balances, Budgets &amp; IOUs</b>`,
    `• <code>/pocket 25000</code> · <code>/pocket +5000</code> · <code>/budget 18000</code>`,
    `• <code>/lent Jo 1500 tickets</code> · <code>/owed</code> · <code>/repaid Jo 500</code>`,
    ``,
    `<b>🎉 Events, Reminders &amp; Settings</b>`,
    `• <code>/dashboard</code> · <code>/events</code> · <code>/reminders</code> · <code>/config</code>`,
    ``,
    `<i>Tap Expand Full Command Guide below for all 24 commands and exact syntaxes.</i>`,
  ].join("\n");
}

export function renderHelpCard(): string {
  return [
    `<b>❓ Command Guide</b> · <code>All Commands</code>`,
    `<i>Legend: &lt;required&gt; · [optional] · Reply to any slip with a photo/PDF to attach a receipt.</i>`,
    ``,
    `<b>🖥️ Daily Spend &amp; Live Dashboard</b>`,
    `• <code>/start</code> — 🍀 Check if Alive &amp; quick launchpad`,
    `• <code>/add</code> or <code>450</code> — ➕ Record New Expense (guided flow)`,
    `• <code>shawarma 200</code> · <code>1.5k shoes upi</code> · <code>yesterday 400 cab</code>`,
    `• <code>/dashboard</code> — 🖥️ Refresh &amp; pin Live Dashboard`,
    `• <code>/today</code> · <code>/month</code> · <code>/recent</code> — 🌞 Today's Expense &amp; 📅 Month Overview`,
    `• <code>/export [YYYY-MM]</code> — 📦 Download CSV Report (month, ledger, or event)`,
    ``,
    `<b>📒 Long-Term Ledgers</b> <i>(Multi-month personal logs)</i>`,
    `• <code>/ledger</code> — View all long-term ledgers (Doctor, Advocate, Home…)`,
    `• <code>/ledger new &lt;name&gt; [budget]</code> — Create ledger + optional solo topic`,
    `• <code>/ledger &lt;name&gt; &lt;amt&gt; &lt;note&gt; [upi|cash|card]</code> — Log entry`,
    `• <code>/ledger budget &lt;name&gt; &lt;amt|0&gt;</code> — Set or clear ledger budget`,
    ``,
    `<b>💰 Balances, Income &amp; IOUs</b>`,
    `• <code>/pocket &lt;amt|+amt|-amt&gt;</code> — 💰 Set or adjust balances (<code>/addbal</code> also supported)`,
    `• <code>/budget &lt;amt&gt;</code> · <code>/budget &lt;cat&gt; &lt;amt&gt;</code> — 💸 Set monthly, category, or event budget`,
    `• <code>/lent &lt;person&gt; &lt;amt&gt; [reason]</code> — 🫴 Record Money Owed To Me`,
    `• <code>/owed [person]</code> — 💵 View Money Owed To Me`,
    `• <code>/repaid &lt;person|IOU-ID&gt; &lt;amt|all&gt;</code> — 📝 Log Settlement`,
    ``,
    `<b>🎉 Shared Events &amp; Pools</b> <i>(inside any #Event topic)</i>`,
    `• <code>/events</code> — 🎉 Event Dashboard &amp; active events`,
    `• <code>/pool</code> · <code>/status</code> · <code>/pool atm|bank|swap amt</code> — 🌡️ Pool Info &amp; bucket swaps`,
    `• <code>/members</code> · <code>/member add</code> · <code>/member remove</code> · <code>/member merge</code> — ⭐ Manage Event Members`,
    `• <code>/deposit [member] &lt;amt&gt; [cash|upi]</code> — 💳 Record an Event Pool Deposit`,
    `• <code>/settle</code> · <code>/report</code> — ✅ Settlement Summary &amp; 📋 Overview Summary`,
    `• <code>/mirror [collab]</code> — ⧉ Link Event Groups`,
    ``,
    `<b>🔔 Reminders, Safety &amp; Settings</b>`,
    `• <code>/reminders [daily|3d|weekly|off]</code> — 🔔 Reminder Management`,
    `• <code>/remind [amt] &lt;note&gt;</code> — ⏰ Post a Manual Reminder`,
    `• <code>/restore &lt;ID&gt;</code> — ♻️ Restore Transaction Record (<code>TX-</code>, <code>BAL-</code>, <code>DEP-</code>, <code>IOU-</code>…)`,
    `• <code>/config [supergroup_id]</code> · <code>/help</code> — ⚙️ Settings &amp; ❓ Command Guide`,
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
    `<b>📦 Export Ready</b> · <code>${escapeHTML(params.label)}</code>`,
    ``,
    swissTable(rows),
  ].join("\n");
}
