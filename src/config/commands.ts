// Native Telegram Slash-Command Reference Specifications
// Managed 100% manually via BotFather — Wayfare never calls Telegram's setMyCommands API.

export interface BotCommandSpec {
  command: string;
  description: string;
}

export const OWNER_BOT_COMMANDS: BotCommandSpec[] = [
  { command: "start", description: "🍀 Check if Alive" },
  { command: "add", description: "➕ Record New Expense" },
  { command: "dashboard", description: "🖥️ Live Dashboard" },
  { command: "ledger", description: "📒 Long Term Ledgers" },
  { command: "today", description: "🌞 Today's Expense" },
  { command: "month", description: "📅 Month Overview" },
  { command: "lent", description: "🫴 Record Money Owed To Me" },
  { command: "owed", description: "💵 View Money Owed To Me" },
  { command: "repaid", description: "📝 Log Settlement" },
  { command: "pocket", description: "💰 Set Balances" },
  { command: "budget", description: "💸 Set Monthly Income" },
  { command: "events", description: "🎉 Event Dashboard" },
  { command: "pool", description: "🌡️ Pool Info" },
  { command: "members", description: "⭐ Manage Event Members" },
  { command: "deposit", description: "💳 Record an Event Pool Deposit" },
  { command: "settle", description: "✅ Settlement Summary" },
  { command: "report", description: "📋 Overview Summary" },
  { command: "mirror", description: "⧉ Link Event Groups" },
  { command: "export", description: "📦 Download CSV Report" },
  { command: "reminders", description: "🔔 Reminder Management" },
  { command: "restore", description: "♻️ Restore Transaction Record" },
  { command: "config", description: "⚙️ Settings" },
  { command: "remind", description: "⏰ Post a Manual Reminder" },
  { command: "help", description: "❓ Command Guide" },
];

export const EVENT_GROUP_BOT_COMMANDS: BotCommandSpec[] = [
  { command: "add", description: "➕ Record New Expense" },
  { command: "dashboard", description: "🖥️ Live Dashboard" },
  { command: "pool", description: "🌡️ Pool Info" },
  { command: "settle", description: "✅ Settlement Summary" },
  { command: "report", description: "📋 Overview Summary" },
];
