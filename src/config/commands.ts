// Native Telegram Slash-Command Reference Specifications
// Managed manually via BotFather — Wayfare does not overwrite your BotFather menu automatically.

export interface BotCommandSpec {
  command: string;
  description: string;
}

export const OWNER_BOT_COMMANDS: BotCommandSpec[] = [
  { command: "add", description: "Record an expense (guided or quick)" },
  { command: "dashboard", description: "Open & pin live dashboard" },
  { command: "track", description: "Long-history personal trackers (Doctor, etc.)" },
  { command: "today", description: "Today's personal spend" },
  { command: "month", description: "Current month personal log" },
  { command: "lent", description: "Record money someone owes you" },
  { command: "owed", description: "View who owes you money" },
  { command: "repaid", description: "Log partial or full IOU repayment" },
  { command: "addbal", description: "Add money to your personal balance" },
  { command: "pocket", description: "Set or adjust monthly pocket (+amt/-amt)" },
  { command: "budget", description: "Set monthly, category, or event budget" },
  { command: "events", description: "List active events & open live pools" },
  { command: "pool", description: "Event status, pool & UPI/Cash swaps" },
  { command: "members", description: "Manage Event Members & link users" },
  { command: "deposit", description: "Record an Event Pool deposit" },
  { command: "settle", description: "Settlement Summary & pending transfers" },
  { command: "report", description: "Tap-to-copy Event Summary" },
  { command: "mirror", description: "Link or manage Event Group chat" },
  { command: "export", description: "Download monthly, tracker, or event CSV" },
  { command: "remind", description: "Post a manual reminder" },
  { command: "reminders", description: "Configure periodic reminders & cadence" },
  { command: "restore", description: "Restore an undone record by ID" },
  { command: "help", description: "Entry quick-start & full command guide" },
  { command: "config", description: "Workspace settings & topic setup" },
];

export const EVENT_GROUP_BOT_COMMANDS: BotCommandSpec[] = [
  { command: "add", description: "Record an expense (guided or quick)" },
  { command: "dashboard", description: "Open & pin live Event dashboard" },
  { command: "pool", description: "View live Event Status & Pool" },
  { command: "settle", description: "View Settlement Summary" },
  { command: "report", description: "Generate tap-to-copy Event Summary" },
];
