import { OWNER_BOT_COMMANDS } from "../../config/commands";
import { formatINR } from "../../domain/money";
import { ReminderCadenceHours } from "../../types/domain";
import {
  escapeHTML,
  formatCadenceLabel,
  formatINRCompact,
  formatTelegramUpdatedTime,
  formatYearMonthLong,
  formatYearMonthShort,
  progressBar,
  swissTable,
  SwissTableRow,
} from "../html";

export interface StartHomeSnapshot {
  yearMonth: string;
  pocketPaise: number;
  spendCapPaise: number;
  personalPaise: number;
  personalCount: number;
  alreadyPaidPaise: number;
  alreadyPaidCount: number;
  tripSharePaise: number;
  activeEventsCount: number;
  activeLedgersCount: number;
  owedToYouPaise: number;
  owedOpenCount: number;
  linkedMirrorsCount: number;
  daysLeft: number;
}

export function renderStartCard(configured: boolean, snapshot?: StartHomeSnapshot): string {
  if (configured && snapshot) {
    const totalSpent = snapshot.personalPaise + snapshot.tripSharePaise;
    const balanceDeductedSpent = Math.max(0, totalSpent - snapshot.alreadyPaidPaise);
    const effectiveBudget =
      snapshot.spendCapPaise > 0 ? snapshot.spendCapPaise : snapshot.pocketPaise;
    const ratio = effectiveBudget > 0 ? totalSpent / effectiveBudget : 0;
    const pctInt = effectiveBudget > 0 ? Math.round(ratio * 100) : 0;

    const lines: string[] = [
      `<b>🍀 Wayfare</b> · <code>${escapeHTML(formatYearMonthLong(snapshot.yearMonth))}</code>`,
    ];

    if (effectiveBudget > 0) {
      lines.push(
        `<code>${progressBar(ratio)}</code> <b>${pctInt}%</b> · ${escapeHTML(formatINRCompact(totalSpent))}/${escapeHTML(formatINRCompact(effectiveBudget))}`
      );
    }

    const rows: SwissTableRow[] = [
      { label: "Total Spent", value: formatINR(totalSpent) },
      { label: `Personal (${snapshot.personalCount})`, value: formatINR(snapshot.personalPaise) },
    ];
    if (snapshot.tripSharePaise > 0 || snapshot.activeEventsCount > 0) {
      rows.push({
        label: `Event Shares (${snapshot.activeEventsCount})`,
        value: formatINR(snapshot.tripSharePaise),
      });
    }
    if (snapshot.alreadyPaidPaise > 0) {
      rows.push({
        label: `Already Paid (${snapshot.alreadyPaidCount})`,
        value: `${formatINR(snapshot.alreadyPaidPaise)} (skip)`,
      });
    }

    if (effectiveBudget > 0) {
      const rem = effectiveBudget - balanceDeductedSpent;
      const safeDaily = Math.max(0, Math.floor(rem / Math.max(1, snapshot.daysLeft)));
      rows.push(
        "---",
        {
          label: snapshot.spendCapPaise > 0 ? "Budget Left" : "Balance Left",
          value: formatINR(rem),
        },
        { label: "Safe Daily", value: `${formatINR(safeDaily)}/d` }
      );
    } else {
      rows.push("---", { label: "Monthly Balance", value: "Not set" });
    }

    if (snapshot.owedToYouPaise > 0) {
      rows.push({
        label: `Owed to You (${snapshot.owedOpenCount})`,
        value: formatINR(snapshot.owedToYouPaise),
      });
    }
    if (snapshot.activeLedgersCount > 0 || snapshot.linkedMirrorsCount > 0) {
      rows.push({
        label: "Active Hubs",
        value: `${snapshot.activeLedgersCount} ledgers · ${snapshot.linkedMirrorsCount} mirrors`,
      });
    }

    lines.push(
      ``,
      swissTable(rows),
      ``,
      `<i>Send <code>shawarma 200</code>, <code>450</code>, or use the buttons below · Updated ${formatTelegramUpdatedTime()}</i>`
    );
    return lines.join("\n");
  }

  if (configured) {
    return [
      `<b>🍀 Wayfare</b> · Active`,
      ``,
      `Personal expense ledger, long-term ledgers &amp; event accountant.`,
      ``,
      `• <b>Quick Spend:</b> Send <code>shawarma 200</code>, <code>450 petrol</code>, bare <code>450</code>, or tap <b>+ Record Expense</b>.`,
      `• <b>Ledger Management:</b> Run <code>/ledger</code> for ongoing logs like Doctor or Advocate.`,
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

export function renderBalancesHubCard(params: {
  yearMonth: string;
  pocketPaise: number;
  spendCapPaise: number;
  totalSpentPaise: number;
  alreadyPaidPaise: number;
  topupsPaise: number;
  topupsCount: number;
  categoryCaps: { category: string; cap_paise: number }[];
}): string {
  const deductedSpent = Math.max(0, params.totalSpentPaise - params.alreadyPaidPaise);
  const balanceLeft = params.pocketPaise > 0 ? params.pocketPaise - deductedSpent : null;

  const rows: SwissTableRow[] = [
    {
      label: "Monthly Balance",
      value: params.pocketPaise > 0 ? formatINR(params.pocketPaise) : "Not set",
    },
  ];
  if (params.topupsPaise > 0) {
    rows.push({
      label: `Pocket Money (${params.topupsCount})`,
      value: `+${formatINR(params.topupsPaise)}`,
    });
  }
  rows.push({
    label: "Spend Budget",
    value: params.spendCapPaise > 0 ? formatINR(params.spendCapPaise) : "Not set",
  });
  if (balanceLeft !== null) {
    rows.push("---", { label: "Balance Left", value: formatINR(balanceLeft) });
  }
  if (params.alreadyPaidPaise > 0) {
    rows.push({ label: "Already Paid", value: `${formatINR(params.alreadyPaidPaise)} (skip)` });
  }

  const lines: string[] = [
    `<b>💰 Balances</b> · <code>${escapeHTML(formatYearMonthShort(params.yearMonth))}</code>`,
    ``,
    swissTable(rows),
  ];

  if (params.categoryCaps.length > 0) {
    const capList = params.categoryCaps
      .slice(0, 6)
      .map((c) => `${escapeHTML(c.category)}: ${escapeHTML(formatINR(c.cap_paise))}`)
      .join(" · ");
    lines.push(``, `<i>Category Caps: ${capList}</i>`);
  }

  lines.push(``, `<i>Set your Monthly Balance, add Pocket Money top-ups, or configure optional budgets below.</i>`);
  return lines.join("\n");
}

export function renderInteractivePromptCard(params: {
  title: string;
  subtitle?: string;
  prompt: string;
  examples: string[];
  errorHint?: string;
}): string {
  const header = params.subtitle
    ? `<b>${escapeHTML(params.title)}</b> · <code>${escapeHTML(params.subtitle)}</code>`
    : `<b>${escapeHTML(params.title)}</b>`;
  const lines: string[] = [
    header,
    ``,
    escapeHTML(params.prompt),
    ``,
    ...params.examples.map((ex) => `• <code>${escapeHTML(ex)}</code>`),
  ];
  if (params.errorHint) {
    lines.push(``, `<i>${escapeHTML(params.errorHint)}</i>`);
  }
  return lines.join("\n");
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
    `<i>Open /start to manage balances, ledgers, events, and mirrors with buttons.</i>`,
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
  const menuLines = OWNER_BOT_COMMANDS.map(
    (c) => `• <code>/${escapeHTML(c.command)}</code> — ${escapeHTML(c.description)}`
  );
  return [
    `<b>❓ Command Guide</b> · <code>Quick Start</code>`,
    `<i>Most actions work in 1–2 taps from <code>/start</code> — no need to memorize commands.</i>`,
    ``,
    `<b>Fast or Guided Spend</b>`,
    `• <code>shawarma 200</code> · <code>450 petrol</code> · <code>300 cab already paid</code>`,
    `• <code>/add</code> or bare <code>450</code> → Amount → Purpose → Method / Already Paid`,
    ``,
    `<b>BotFather Menu Commands (${OWNER_BOT_COMMANDS.length})</b>`,
    ...menuLines,
    ``,
    `<i>Tap Full Command Guide below for every direct shortcut &amp; the copy-paste BotFather list.</i>`,
  ].join("\n");
}

export function renderHelpCard(): string {
  const botFatherBlock = OWNER_BOT_COMMANDS.map((c) => `${c.command} - ${c.description}`).join("\n");
  return [
    `<b>❓ Command Guide</b> · <code>All Commands</code>`,
    `<i>Legend: &lt;required&gt; · [optional] · Reply to any slip with a photo/PDF to attach a receipt.</i>`,
    ``,
    `<b>🖥️ Daily Spend &amp; Already Paid</b>`,
    `• <code>/start</code> — Home hub with live monthly snapshot`,
    `• <code>/add</code> or <code>450</code> — Guided expense wizard (with Already Paid &amp; Ledger picker)`,
    `• <code>shawarma 200</code> · <code>450 cab already paid</code> · <code>yesterday 400 fuel</code>`,
    `• <code>/dashboard</code> · <code>/today</code> · <code>/month</code> · <code>/recent</code> · <code>/export [YYYY-MM]</code>`,
    ``,
    `<b>💰 Balances, Pocket Money &amp; Budgets</b>`,
    `• <code>/balances</code> (alias <code>/balance</code>) — Monthly Balance, Pocket Money &amp; Budgets hub`,
    `• <code>/pocket &lt;amt|+amt|-amt&gt;</code> — Set or adjust Monthly Balance`,
    `• <code>/addbal &lt;amt&gt; [note] [upi|cash|card]</code> — Add Pocket Money top-up`,
    `• <code>/budget &lt;amt&gt;</code> · <code>/budget &lt;cat&gt; &lt;amt&gt;</code> — Optional monthly &amp; category caps`,
    ``,
    `<b>📒 Ledger Management &amp; IOUs</b>`,
    `• <code>/ledger</code> — Full button menu (Create, Budget, History, Monthly, CSV, Manage)`,
    `• <code>/ledger new &lt;name&gt; [budget]</code> · <code>/ledger &lt;name&gt; &lt;amt&gt; &lt;note&gt;</code>`,
    `• <code>/owed [person]</code> · <code>/lent &lt;person&gt; &lt;amt&gt; [reason]</code> · <code>/repaid &lt;person&gt; &lt;amt|all&gt;</code>`,
    ``,
    `<b>🎉 Events, Splits &amp; Mirror Manager</b>`,
    `• <code>/events</code> · <code>/mirror [collab]</code> (works from DM or inside any #Event topic)`,
    `• <code>/pool</code> · <code>/status</code> · <code>/deposit</code> · <code>/settle</code> · <code>/report</code>`,
    `• <code>/members</code> · <code>/member add</code> · <code>/member remove</code> · <code>/member merge</code>`,
    `• <code>/wipe</code> · <code>/hardwipe &lt;#Tag&gt;</code>`,
    ``,
    `<b>🔔 Reminders, Restore &amp; Settings</b>`,
    `• <code>/reminders</code> · <code>/remind [amt] &lt;note&gt;</code> · <code>/restore &lt;ID&gt;</code> · <code>/config</code> · <code>/help</code>`,
    ``,
    `<b>BotFather Command Menu (${OWNER_BOT_COMMANDS.length})</b> <i>(@BotFather → /setcommands)</i>`,
    `<pre>${escapeHTML(botFatherBlock)}</pre>`,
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
