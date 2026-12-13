// Native Telegram Slash-Command Autocomplete Menus
// Registered automatically via setMyCommands during /config.

import { TelegramClient } from "../services/telegram";

export interface BotCommandSpec {
  command: string;
  description: string;
}

export const OWNER_BOT_COMMANDS: BotCommandSpec[] = [
  { command: "menu", description: "Open interactive Main Menu" },
  { command: "today", description: "Today's personal spend" },
  { command: "month", description: "Current month personal log" },
  { command: "recent", description: "Recent personal expenses" },
  { command: "lent", description: "Record money someone owes you" },
  { command: "owed", description: "View who owes you money" },
  { command: "repaid", description: "Log partial or full IOU repayment" },
  { command: "pocket", description: "Set monthly pocket / income" },
  { command: "budget", description: "Set monthly, category, or event budget" },
  { command: "pool", description: "Event status, pool & UPI/Cash swaps" },
  { command: "members", description: "Manage Event Members & link users" },
  { command: "deposit", description: "Record an Event Pool deposit" },
  { command: "settle", description: "Settlement Summary & pending transfers" },
  { command: "report", description: "Tap-to-copy Event Summary" },
  { command: "mirror", description: "Link or manage Event Group chat" },
  { command: "export", description: "Download monthly or event CSV" },
  { command: "remind", description: "Post a manual reminder" },
  { command: "reminders", description: "Toggle automated split nudges" },
  { command: "settings", description: "Voice tone, nudges & workspace setup" },
  { command: "tone", description: "Switch reply voice tone" },
  { command: "restore", description: "Restore an undone record by ID" },
  { command: "wipe", description: "Archive the current event" },
  { command: "help", description: "Quick-start & full command syntax guide" },
  { command: "config", description: "Provision workspace topics & menu" },
];

export const EVENT_GROUP_BOT_COMMANDS: BotCommandSpec[] = [
  { command: "add", description: "Submit an expense (Collab mode)" },
  { command: "pool", description: "View live Event Status & Pool" },
  { command: "settle", description: "View Settlement Summary" },
  { command: "report", description: "Generate tap-to-copy Event Summary" },
];

export async function syncTelegramCommandMenu(
  tg: TelegramClient,
  ownerSupergroupId?: string | number | null
): Promise<boolean> {
  const calls = [
    tg.setMyCommands(OWNER_BOT_COMMANDS, { type: "all_private_chats" }),
    tg.setMyCommands(EVENT_GROUP_BOT_COMMANDS, { type: "all_group_chats" }),
    tg.setMyCommands(OWNER_BOT_COMMANDS, { type: "default" }),
  ];
  if (ownerSupergroupId) {
    calls.push(
      tg.setMyCommands(OWNER_BOT_COMMANDS, {
        type: "chat",
        chat_id: ownerSupergroupId,
      })
    );
  }
  const results = await Promise.all(calls);
  return results.every((res) => res.ok);
}
