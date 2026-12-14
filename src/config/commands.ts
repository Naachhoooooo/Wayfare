// Native Telegram Slash-Command Reference Specifications
// Managed 100% manually via BotFather — Wayfare never calls Telegram's setMyCommands API.

export interface BotCommandSpec {
  command: string;
  description: string;
}

export const OWNER_BOT_COMMANDS: BotCommandSpec[] = [
  { command: "start", description: "Home & Live Snapshot" },
  { command: "add", description: "Record New Expense" },
  { command: "dashboard", description: "Live Dashboard" },
  { command: "balances", description: "Monthly Balance & Pocket Money" },
  { command: "ledger", description: "Ledger Management" },
  { command: "owed", description: "Money Owed to Me" },
  { command: "events", description: "Events & Splits" },
  { command: "mirror", description: "Mirror Manager" },
  { command: "reminders", description: "Reminders" },
  { command: "config", description: "Settings" },
  { command: "help", description: "Command Guide" },
];

export const EVENT_GROUP_BOT_COMMANDS: BotCommandSpec[] = [
  { command: "add", description: "Record New Expense" },
  { command: "dashboard", description: "Live Dashboard" },
  { command: "pool", description: "Pool Info" },
  { command: "settle", description: "Settlement Summary" },
  { command: "report", description: "Overview Summary" },
];
