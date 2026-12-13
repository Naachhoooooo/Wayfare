// Dynamic /tone Voice Dictionary (Default: MINIMAL)
// Strictly quarantined to conversational micro-copy — NEVER inside financial slips, dashboards, or reports.

import { Tone } from "../types/domain";
import { escapeHTML } from "./html";

export type VoiceKey =
  | "topic_created"
  | "topic_closed"
  | "topic_reopened"
  | "receipt_archived"
  | "tone_switched"
  | "settled_clean"
  | "nudge_header"
  | "undo_wipe";

const DICTIONARY: Record<Tone, Record<VoiceKey, string>> = {
  MINIMAL: {
    topic_created: "Trip ledger initialized.",
    topic_closed: "Topic closed. Run final settlement below.",
    topic_reopened: "Trip ledger reopened.",
    receipt_archived: "Moved to Receipts and cleared from chat.",
    tone_switched: "Voice set to MINIMAL.",
    settled_clean: "All settled.",
    nudge_header: "Pending settlement:",
    undo_wipe: "Trip restored to active ledgers.",
  },
  BOLD: {
    topic_created: "Trip ledger locked in. Set your cap and start logging.",
    topic_closed: "Topic closed. Execute final settlement below.",
    topic_reopened: "Trip reactivated. Ready for entries.",
    receipt_archived: "Bill verified, stripped from thread, and indexed in Receipts.",
    tone_switched: "Active voice updated to BOLD.",
    settled_clean: "Ledger balanced. Zero outstanding transfers.",
    nudge_header: "Outstanding balance pending clearance:",
    undo_wipe: "Archive reversed. Event ledger live.",
  },
  GENZ: {
    topic_created: "New side quest unlocked. Trip ledger locked in — drop your spends.",
    topic_closed: "Trip wrapped. Tap below to run the final split and clear the board.",
    topic_reopened: "Back in action. Trip ledger is live again.",
    receipt_archived: "Receipts secured. Cleared the clutter and filed it cleanly.",
    tone_switched: "Vibe check passed. Switched voice to GENZ.",
    settled_clean: "Zero debt. Everybody's square — rare W.",
    nudge_header: "Friendly nudge before this turns into ancient history:",
    undo_wipe: "Event revived. All historical balances are live again.",
  },
};

export function voiceLine(tone: Tone, key: VoiceKey): string {
  return escapeHTML(DICTIONARY[tone]?.[key] ?? DICTIONARY.MINIMAL[key]);
}
