import { formatINR } from "../../domain/money";
import { Tone } from "../../types/domain";
import { escapeHTML, swissTable, SwissTableRow } from "../html";

export function renderStartCard(configured: boolean): string {
  if (configured) {
    return [
      `<b>Wayfare</b> · Active`,
      ``,
      `Personal expense ledger &amp; event accountant.`,
      ``,
      `• Log daily spends in <b>Personal</b> or directly in DM.`,
      `• Create any <code>#Topic</code> in your Supergroup to start an event.`,
      `• Use the quick actions below or run <code>/help</code> anytime.`,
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

export function renderHelpCard(): string {
  return [
    `<b>Wayfare</b> · Command Reference`,
    ``,
    `<b>Personal Ledger</b> <i>(Personal topic or DM)</i>`,
    `• <code>2 shawarma 240</code> · <code>1.5k shoes upi</code> · <code>yesterday 400 cab</code> · <code>20 nov 500 cab</code>`,
    `• <code>/today</code> — Today's personal spend`,
    `• <code>/month</code> · <code>/recent</code> — Monthly &amp; recent personal log`,
    `• <code>/export [YYYY-MM]</code> — Download monthly CSV (or event CSV in <code>#Event</code>)`,
    ``,
    `<b>Money Lent &amp; IOUs</b> <i>(Personal receivables)</i>`,
    `• <code>/lent &lt;person&gt; &lt;amount&gt; [reason] [cash|upi]</code> — Record money owed to you`,
    `• <code>/owed [person]</code> — Open receivables summary &amp; interactive picker`,
    `• <code>/repaid &lt;person|IOU-ID&gt; &lt;amount|all&gt;</code> — Log partial or full repayment`,
    ``,
    `<b>Pocket &amp; Budgets</b>`,
    `• <code>/pocket 25000</code> — Set monthly pocket / income`,
    `• <code>/budget 18000</code> · <code>/budget food 6000</code> — Monthly or category budget`,
    `• <code>/budget 20000</code> · <code>/budget +5000</code> · <code>/budget -2000</code> — Event budget (in <code>#Event</code>)`,
    ``,
    `<b>Events &amp; Members</b> <i>(inside any #Event topic, e.g. #Goa2026)</i>`,
    `• <code>1200 dinner</code> · <code>by:jo 500 fuel</code> · <code>600 snacks pool cash</code>`,
    `• <code>900 cab @jo @viz</code> · <code>900 cab only:@jo @viz</code>`,
    `• <code>/members</code> — Active Ledger &amp; Unmapped Group Members panel`,
    `• <code>/member add &lt;name|@user|id&gt;</code> — Add virtual or Telegram-linked members`,
    `• <code>/member remove &lt;username/alias&gt;</code> — Soft-deactivate member`,
    `• <code>/member merge &lt;alias&gt; &lt;@user/id&gt;</code> — Link virtual member or merge duplicates`,
    ``,
    `<b>Event Pool, Settlements &amp; Reports</b> <i>(inside #Event)</i>`,
    `• <code>/deposit [member] &lt;amount&gt; [cash|upi]</code> — Record pool deposit`,
    `• <code>/pool</code> · <code>/status</code> — Event status, budget meter &amp; UPI/Cash pool`,
    `• <code>/pool atm &lt;amt&gt;</code> · <code>/pool bank &lt;amt&gt;</code> — Move UPI ↔ Cash`,
    `• <code>/pool swap &lt;amt&gt; &lt;from&gt; &lt;to&gt;</code> — Rebalance pool buckets`,
    `• <code>/settle</code> — Settlement Summary, Rounding Dust &amp; Settlements picker`,
    `• <code>/report</code> — Tap-to-copy Event Summary`,
    ``,
    `<b>Event Group Mirroring</b>`,
    `• <code>/mirror [collab]</code> — Link Event Group (Read-Only or Collab) or manage link`,
    `• <code>/mirror &lt;group_id&gt; [collab]</code> — Direct link by group chat ID`,
    `• <code>/add &lt;expense&gt;</code> — Submit expense in Collab Event Group (Manager approves)`,
    `• Event Group commands: <code>/pool</code> · <code>/status</code> · <code>/settle</code> · <code>/report</code>`,
    ``,
    `<b>Workspace, Reminders &amp; Safety</b>`,
    `• <code>/start</code> · <code>/help</code> — Status overview &amp; this command reference`,
    `• <code>/config [supergroup_id]</code> — Provision topics &amp; sync Telegram / menu`,
    `• <code>/tone [minimal|bold|genz]</code> — Switch conversational reply voice`,
    `• <code>/remind [amount] &lt;note&gt;</code> — Post a sounded reminder to Reminders`,
    `• <code>/reminders [on|off]</code> — View or toggle automated split nudges`,
    `• <code>/restore &lt;ID&gt;</code> — Restore undone <code>TX-</code>, <code>DEP-</code>, <code>SWP-</code>, <code>ADJ-</code>, or <code>IOU-</code> record`,
    `• <code>/wipe</code> · <code>/hardwipe &lt;#Tag&gt;</code> — Archive or permanently purge an event`,
    `<i>Reply to any expense slip with a photo or PDF to archive its receipt.</i>`,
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
