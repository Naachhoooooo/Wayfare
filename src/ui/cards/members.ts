import { displayHandle, formatINR } from "../../domain/money";
import { ParticipantRecord, UnmappedGroupMember } from "../../types/domain";
import { escapeHTML, swissTable } from "../html";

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

  const unmappedSection: string[] = [``, `<b>Unmapped Group Members (${unmapped.length})</b>`];

  if (unmapped.length > 0) {
    const unmappedLines = unmapped.map((u) => {
      const label = displayHandle(u.username, u.first_name);
      const seenSuffix = u.seen_in_event_tag
        ? ` - seen in <code>${escapeHTML(u.seen_in_event_tag)}</code>`
        : "";
      return `• ${escapeHTML(label)} - <code>${u.telegram_id}</code>${seenSuffix}`;
    });
    unmappedSection.push(unmappedLines.join("\n"));
  } else {
    unmappedSection.push(
      `<i>No unmapped users seen yet. Members appear here once they use a bot command or button in the Event Group.</i>`
    );
  }

  return [
    `<b>⭐ Event Members</b> · <code>${escapeHTML(params.eventTag)}</code>`,
    ``,
    `<b>Active Ledger Members (${params.members.length})</b>`,
    memberLines.join("\n"),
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
