# Changelog

All notable changes to **Wayfare** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [4.2.0] - 2026-12-14

### Added
- **Running Casebook Ledgers (`/ledger` Redesign)**:
  - Multi-word ledger names (e.g., `Ajay Advocate`, `Home Renovation`) preserved cleanly across cards, inline buttons, CSV exports, and `/ledger <name>` commands.
  - **Standalone by default (`include_in_monthly = 0`)**: every new ledger stays completely isolated from your Monthly Balance and Monthly Spend until you tap **`Link Balance: Off`** → **`Link Balance: On`**.
  - **Two-sided entries & per-ledger calculations**: log **Expenses** with 1-tap **`Pending` ↔ `Cleared`** toggling per entry, **Deposits** (`+50,000 Deposited by Mom`), and zero-amount dated **Milestone Notes** (`16 Sept 2025 Kochi Train`). Each ledger automatically calculates **Total Expenses**, **Cleared**, **Pending**, **Deposited**, **Net Balance / Net Deficit**, and **Pending vs Deposit**.
  - **Buttons + Quick Natural Text + Multi-Line Paste Import**: tap **`+ Expense`**, **`+ Deposit`**, or **`+ Note/Paste`**, type `/ledger <name> ...`, or paste an entire multi-line note (e.g., from Apple Notes) to review a summary preview and confirm import with 1-tap batch Undo in `#Audit Log`.
  - **Filterable Individual Entries View**: browse entries by `All`, `Pending`, `Cleared`, or `Deposits`, inspect any individual entry, toggle `Mark Cleared` / `Mark Pending`, or soft-delete with `#Audit Log` Undo.
- **Official Telegram Live Relative Timestamps (`<tg-time unix="..." format="r">`)**:
  - Upgraded the `Updated ...` footer across all 5 live cards (Monthly Dashboard, `/start` Home, Event Pool Status, Settlements Overview, and Running Ledger dashboards) to Telegram's native `<tg-time>` HTML tag so relative timestamps tick live in Telegram without extra bot edits.

### Fixed
- **Codebase Audit Hardening (15 Edge-Case & Integrity Fixes)**:
  - **Exact-first IOU Repayment & Snapshot Undo**: exact person matches win over prefix neighbors, ambiguous prefixes prompt for clarification instead of settling another person's debt, and single-item IOU clearances preserve exact `paid_paise` snapshots on Undo.
  - **Atomic Balance & Accounting Accuracy**: batched credit create/void/restore updates atomically, computed uncapped `SUM(amount_paise)` for `/today` and `/month` totals even past 50 items, and transferred event custodian ownership cleanly during `/member merge`.
  - **Strict Event/Vault Scoping & Receipt Isolation**: enforced Owner-vault boundary before natural expense parsing, verified active event membership on payer/shortfall/deposit/receipt actions, rejected unknown member aliases instead of silently falling back, and kept paused/read-only drafts recoverable while clearing archived-event drafts.
  - **Safe Rendering, CSV Neutralization & Reminders**: escaped user text on restore cards, neutralized formula-leading CSV text cells, tightened manual reminder amount parsing so ordinals like `"2nd"` aren't parsed as rupee amounts, delivered standalone DM reminder cards interactively, and hydrated missing bot usernames when toggling mirror modes.

## [4.1.0] - 2026-12-14

### Added
- **`/balances` Command & Unified `Balances` Hub (`src/handlers/commands/personal.ts`, `src/handlers/callbacks/hub.ts`, `src/ui/cards/onboarding.ts`)**:
  - Added `/balances` (with `/balance` alias) directly to the Owner command router and the curated manual `@BotFather` `/setcommands` list (**11 commands total**).
  - Unified personal balance management around **Monthly Balance** (`Set Monthly Balance` / `/pocket`) and incremental **Pocket Money** top-ups (`+ Add Pocket Money` / `/addbal`, defaulting bare amounts to `"Pocket Money"` with full `BAL-` receipt, `Method ↻`, and 1-tap `Undo` in chat and `#Audit Log`), alongside optional **Monthly Budget** and **Category Budget** controls.
- **Complete BotFather & Slash-Command Reference in `/help` (`src/ui/cards/onboarding.ts`, `src/config/commands.ts`)**:
  - Updated `/help` Quick Start to dynamically list all **11 BotFather menu commands** at a glance.
  - Updated `/help full` (`Full Command Guide`) to document every single supported slash command alongside the copy-paste `@BotFather` `/setcommands` `<pre>` block (continuing to never call Telegram's `setMyCommands` API).

### Changed
- **Renamed `Balances & Budgets` → `Balances` Everywhere (`src/ui/keyboards.ts`, `src/ui/cards/dashboard.ts`, `src/ui/cards/onboarding.ts`, `src/ui/cards/system.ts`)**:
  - Renamed the button on `/start` and `/dashboard` to **`Balances`**, renamed hub buttons to **`Set Monthly Balance`** and **`+ Add Pocket Money`** (100% emoji-free), and standardized card labels across `/start`, `/dashboard`, `/balances`, Monthly Digest, and balance receipts to **Monthly Balance**, **Pocket Money**, and **Balance Left**.

## [4.0.0] - 2026-12-14

### Added
- **Universal `#Audit Log` Undo & Restore (`src/handlers/callbacks/audit.ts`, `src/services/audit.ts`)**:
  - Automatically attaches a clean **`Undo`** inline button to every undoable `#Audit Log` entry across personal & event expenses (`TX`), balance top-ups (`BAL`), IOUs (`IOU`), IOU repayments (`IR`), pool deposits (`DEP`), pool swaps (`SWP`), budget adjustments (`ADJ`), settlement clearances (`SET`), ledger creations (`TKC`), ledger archives (`TKA`), and budget/repayment undo tokens (`ACT`).
  - Preserves the immutable audit trail by editing `#Audit Log` entries in place (`Undone by ...`) and swapping to a **`Restore`** button where applicable instead of deleting audit records.
- **Already-Paid Historical Expenses (`already_paid` across Parser, Guided Wizard, Saved Slips & Balance Math)**:
  - Mark any expense as **Already Paid** during Step 3/3 of guided entry (`Balance: Deduct Now ↻` ↔ `Balance: Already Paid (Skip Deduct) ↻`), via natural-language keywords (`300 cab already paid`, `prepaid`, `paid already`, `prior`), or on any saved personal expense slip (`Already Paid: OFF ↻` ↔ `Already Paid: ON ↻`).
  - Counts in monthly spend totals, personal count, category breakdowns, period logs, ledgers, and CSV exports while **skipping pocket/budget balance deduction and Safe Daily subtraction** (surfaced as `Already Paid (N) · ₹X (skip)` on `/start` and `/dashboard`).
  - Zero-downtime D1 schema self-healing adds `already_paid` to `transactions` and `tx_drafts` automatically.
- **Enriched `/start` Home Hub & Interactive Balances & Budgets Menu (`src/handlers/callbacks/hub.ts`, `src/ui/cards/onboarding.ts`)**:
  - Upgraded `/start` with a live monthly snapshot (progress bar, Total Spent, Personal, Event Shares, Already Paid, Budget/Pocket Left, Safe Daily, Owed to You, and active Ledgers/Mirrors counts).
  - Added an interactive **`Balances & Budgets`** hub (`Set Pocket`, `Add Balance`, `Monthly Budget`, `Category Budget`), **`+ Record Lent`** in `/owed`, and **`+ Manual Reminder`** in `/reminders`—eliminating the need to memorize parameterized slash commands.
- **Redesigned Ledger Management (`/ledger`) with Soft Detach & Safe Delete (`src/handlers/callbacks/trackers.ts`, `src/db/trackers.ts`, `src/ui/cards/trackers.ts`)**:
  - Added a dedicated **`Manage`** panel inside every ledger with **`Archive Ledger`**, **`Soft Detach (Keep Personal)`** (unlinks all transactions back to personal spend, cleans solo-topic copies, and archives the ledger), and two-option **`Delete Ledger`** confirmation (**`Delete · Keep Entries`** vs **`Delete Ledger & All Entries`**).
- **Redesigned Mirror Manager (`/mirror`) with Pause/Resume Sync & Collaborative Member Edit Approval (`src/handlers/callbacks/mirror.ts`, `src/handlers/callbacks/tx-edit.ts`, `src/db/mirrors.ts`)**:
  - `/mirror` now works anywhere: opens the **Mirror Manager Hub** outside `#Event` topics (listing all active events and link statuses) and direct event mirror controls inside `#Event` topics.
  - Added **`Link Event Group →`**, confirmed **`Unlink Group`** → **`Confirm Unlink & Leave`**, **`Pause Sync` / `Resume Sync`** (`is_paused` gating mirror delivery and member submissions), and **`Sync Mode: Manager Only ↻` ↔ `Sync Mode: Collaborative ↻`**.
  - In **Collaborative** mode, Event Group members can submit new expenses **and request edits on Amount, Note, or Category** on mirrored slips; every request routes to the private `#Event` topic for Event Manager approval (**`Approve Edit`** / **`Decline`**) and updates both ledgers & slips cleanly on approval.

### Changed
- **Strictly Emoji-Free Inline Buttons & Seamless In-Place Navigation (`src/ui/keyboards.ts`, `src/handlers/callbacks/`)**:
  - Removed every emoji from all inline keyboard buttons across the entire bot (clean typography with `+`, `←`, `→`, `·`, `↻`, `•`, `▾`), while retaining subtle icons in card headers and the Line-1 solid-block pinned progress HUD.
  - Wired smooth in-place navigation (`← Home`, `← Back`, `← Mirrors`, `← Ledgers`, `← Settings`) while strictly protecting pinned Supergroup and DM dashboard cards from ever being overwritten.
- **Curated 10-Command BotFather Menu (`src/config/commands.ts`)**:
  - Distilled the recommended manual `@BotFather` `/setcommands` list from 24 commands down to 10 essential hubs (`start`, `add`, `dashboard`, `ledger`, `owed`, `events`, `mirror`, `reminders`, `config`, `help`) while keeping every legacy slash command 100% functional if typed.

### Fixed
- **Cold-Isolate Reliability & Schema Self-Healing**:
  - Hardened `ensureSchema()` calls on cold Cloudflare Worker isolates across `transactions`, `tx_drafts`, `event_mirrors` (`is_paused`), and `personal_ious` (`source_chat_id`, `source_message_id`), added automatic stale-prompt cleanup on any slash command, ensured all `callback_data` payloads remain strictly `<= 64` UTF-8 bytes, and gated Event Group `TX_EDIT_PROMPT` checks for zero D1 writes on group banter.

## [3.14.0] - 2026-12-13

### Added
- **Complete Button-Driven `/ledger` Management Menus (`src/handlers/callbacks/trackers.ts`, `src/ui/cards/trackers.ts`, `src/ui/keyboards.ts`)**:
  - Added full interactive controls directly inside `/ledger` with zero slash commands required: **`➕ New Ledger`** (guided 1-message create prompt), **`📜 History`** (8-per-page paginated ledger log), **`💸 Budget`** (quick presets `₹10k` / `₹25k` / `₹50k` / `₹1L`, **`✏️ Custom Amount`** supporting absolute and `+/-` adjustments, and `Remove Budget`), **`Monthly: ON/OFF`**, **`📦 Export CSV`**, safe two-step **`🗄️ Archive`** confirmation, and **`🗄️ Archived (N)`** browsing with one-tap **`♻️ Restore Ledger`**.
- **One-Tap Transaction Routing to Long-Term Ledgers (`src/services/ledger-routing.ts`, `src/handlers/callbacks/tx.ts`, `src/handlers/drafts.ts`)**:
  - Added a **`📒 Ledger`** (or **`📒 #Tag`**) button on every saved personal expense slip so you can assign, switch, or unlink a transaction from any active Long-Term Ledger in two taps.
  - Added a **`📒 Ledger: Personal ▾`** destination picker on Step 3/3 of guided expense entry (`/add`, `➕ Record Expense`, or bare amount) whenever active ledgers exist.
  - Routing a transaction into a ledger with a solo Supergroup `#Topic` updates lifetime & monthly totals, refreshes pinned dashboards, posts a live synchronized slip copy inside that ledger's topic, and automatically cleans up or syncs companion copies on edit, re-route, unlink, receipt attachment, or Undo.

## [3.13.0] - 2026-12-13

### Fixed
- **Live Cloudflare D1 Guided Expense Save (`[ UPI ]` / `[ Cash ]` / `[ Card ]`)**:
  - Added full `LedgerRepo.ensureSchema()` self-healing covering all 13 evolutionary `transactions` columns (`tracker_id`, `split_mode`, `approval_status`, `parent_tx_id`, receipt metadata, source/mirror coordinates) plus an automatic 1-time retry inside `recordExpenseAtomic()` whenever D1 reports a missing column on older production databases deployed via GitHub auto-deploy.
  - Hardened `ensureColumns()` (`src/db/schema.ts`) with quoted `PRAGMA table_info("...")`, case-insensitive column matching, and a `PRAGMA`-free fallback that runs `ALTER TABLE` directly (ignoring only `"duplicate column name"`).
  - Kept draft auto-restoration on commit failure while logging `TX_SAVE_ERR` to `#Audit Log` and surfacing a concise 1-line diagnostic reason in the Owner's alert popup (while keeping non-owner alerts generic).

### Changed
- **Renamed `/track` → `/ledger` (`📒 Long-Term Ledgers`) & Removed `/track` Completely**:
  - Replaced all `/track` and `/tracker` routing, card copy, CSV headers (`Ledger`), filenames (`wayfare-ledger-<slug>.csv`), and button labels (`📒 Ledgers`, `📒 Switch to Long-Term Ledger`, `← Ledgers`) with `/ledger` and **Long-Term Ledgers**, while keeping the underlying D1 `personal_trackers` table and `tracker_id` column intact for zero-downtime upgrades.
- **Unified Icon-Led Card Headers, Command Guide & Buttons**:
  - Updated all primary Telegram card headers, `/help` Quick Start & Full Command Guide, inline buttons, and `README.md` BotFather copy-paste list to match the curated 24-command menu (`🍀`, `➕`, `🖥️`, `📒`, `🌞`, `📅`, `🫴`, `💵`, `📝`, `💰`, `💸`, `🎉`, `🌡️`, `⭐`, `💳`, `✅`, `📋`, `⧉`, `📦`, `🔔`, `♻️`, `⚙️`, `⏰`, `❓`) while preserving the Line-1 solid-block pinned progress HUD (`██████░░░░ 60%`).

### Removed
- **Telegram `setMyCommands` API Method**:
  - Removed `TelegramClient.setMyCommands()` completely from `src/services/telegram.ts` so your manual BotFather `/` menu is never overwritten by the bot.

## [3.12.1] - 2026-12-13

### Fixed
- **Guided Transaction Save (`[ UPI ]` / `[ Cash ]` / `[ Card ]` `"Draft expired"` Fix)**:
  - Replaced silent `ALTER TABLE` blocks across all 7 runtime schema guards (`src/db/trackers.ts`, `src/db/drafts.ts`, `src/db/workspace.ts`, `src/db/reminders.ts`, `src/db/ious.ts`, `src/db/events.ts`, `src/db/mirrors.ts`) with a shared D1-safe `ensureColumns()` helper (`src/db/schema.ts`) that avoids inline `REFERENCES` in runtime `ALTER TABLE`, ignores only genuine `"duplicate column name"` races, and never poisons per-isolate `WeakSet` caches on GitHub auto-deployments.
  - Added automatic draft restoration (`DraftsRepo.restoreDraft`) around `commitConsumedDraft()` plus pre-commit `amount_paise > 0` validation so any transient database error preserves the user's draft and prompts cleanly to retry instead of showing `"Draft expired or already saved."`
  - Extended guided draft TTL from 10 minutes to 30 minutes (`DRAFT_TTL_SECONDS = 1800`), persisted fallback `draft_message_id` when in-place card edits fall back to sending a new message, and awaited stale-draft deletion synchronously before slash commands.
- **Global Callback Error Boundary & Zero Hanging Spinners**:
  - Added a top-level `try/catch` error boundary in `handleCallbackQuery()` and a webhook-level callback acknowledgment fallback in `src/index.ts`, plus explicit `answerCallbackQuery()` calls on every early-return guard in `tx.ts`, `settings.ts`, and `event.ts`.
- **Private DM Dashboard Shortcuts (`This Month Log`, `Export CSV`, `Refresh`)**:
  - Stripped Supergroup `topic_personal` `message_thread_id` when sending `This Month Log` and `Export CSV` inside Private DM chats, and passed `dmChatId` explicitly when tapping `Refresh` on the DM dashboard.
- **Ledger, Tracker, IOU & Reminder Consistency**:
  - Upgraded personal receipt `Method` toggle from 2-way (`UPI ↔ CASH`) to 3-way (`UPI → CASH → CARD → UPI`).
  - Protected pinned Supergroup and DM dashboard message IDs when opening the `Trackers` overview.
  - Skipped monthly category budget alerts when editing categories on excluded Personal Tracker entries (`include_in_monthly = 0`).
  - Restricted partial `/repaid` reminder clearing to settled IOUs (`settledIds`) only, switched `CB.IOU_UNDO` to `tg.deleteOrRedact()` for >48h cards, ensured `event_seen_users` is created automatically at runtime, and switched reminder scheduling to `getOwnerId(env)`.

### Added
- Automated regression suite (`tests/drafts-and-reliability.test.ts`) verifying live pre-v3.12 D1 schema upgrades, guided `[ UPI ]` saving and automatic draft restoration on transient DB failures, global callback error boundaries, Private DM dashboard delivery, 3-way personal payment cycling, and IOU partial-repayment / >48h undo safety.

## [3.12.0] - 2026-12-13

### Added
- **Long-History Personal Trackers (`/track` Folders & Solo Supergroup Topics)**:
  - Dedicated `personal_trackers` D1 ledger (`migrations/0005_trackers_and_reminder_prefs.sql` + idempotent once-per-isolate `ensureSchema()` guard in `src/db/trackers.ts`) for tracking multi-month ongoing personal expenses (such as Doctor, Advocate, or Home) separately from shared group Events.
  - Supports `/track`, `/track new <name> [budget]`, `/track <name> <amt> <note>`, `/track budget <name> <amt>`, 1-tap `Switch to Personal Tracker` on newly created Supergroup `#Topic`s, live pinned lifetime tracker dashboards with optional budget progress bars, `Monthly: ON/OFF` toggle, guided `+ Add Entry` flow, and lifetime CSV export (`buildTrackerCsv`).
- **Configurable Periodic Reminders & Redesigned Actionable Reminder Cards (`src/services/reminders.ts`)**:
  - Dedicated **Reminders Settings** panel accessible from `/config`, `/reminders [on|off|daily|3d|weekly]`, or pinned directly inside the `#Reminders` topic (`Pin in #Reminders`) with one-tap cadence controls (`Off`, `Daily`, `3 Days`, `Weekly`), independent toggles for `IOUs` & `Splits`, and `Check Due Now`.
  - Replaced legacy `<pre>` copy-box reminder messages with clean, native-HTML reminder cards (`renderIouReminderCard`, `renderManualReminderCard`, `renderSplitReminderCard`) featuring direct `Mark Repaid · ₹X` settlement, `Snooze 3d`, and `Resolve` actions.
- **Pinned Message Line 1 Solid-Block HUD (`src/ui/html.ts`, `src/ui/cards/`)**:
  - Upgraded `progressBar()` across all dashboards, trackers, drafts, alerts, and reports to crisp solid blocks (`██████░░░░ 60%`) and placed a compact ~36-character progress meter (`██████░░░░ 60% · Dec · ₹15k/₹25k`) on Line 1 of every pinned Monthly Dashboard, Event Pool, and Personal Tracker card so live progress renders directly inside Telegram's single-line pinned banner.

### Changed
- **Clean, Deduplicated Person-First `/owed` Menu (`src/ui/cards/ious.ts`, `src/handlers/callbacks/ious.ts`)**:
  - Removed the duplicated `Open Entries` section so each borrower appears once with their total outstanding balance and compact 2-column person buttons (`Hashim · ₹5k`). Tapping a person opens their consolidated profile with `Mark All Repaid`, per-entry drill-down, and `Remind All`.
- **Streamlined Settings (`/config`) & Manual Command Menu Management**:
  - Removed all automatic Telegram `setMyCommands` sync calls (`syncTelegramCommandMenu`) and the `Sync / Menu` button so you can manage the BotFather `/` menu manually.
  - Simplified `/config` into a clean 2×2 Settings panel (`Verify Topics`, `Re-pin Dashboards`, `Reminders Settings`, `Relink Chat`) and bumped Worker healthcheck to `Wayfare v3.12 Online`.

### Fixed
- **Direct One-Line Expense Logging in Bot DM (`shawarma 200`)**:
  - Cleared stale open `tx_drafts` sessions whenever a slash command is run and bypassed/cancelled stale `AMOUNT`/`METHOD` drafts whenever a complete one-line expense (e.g. `shawarma 200`) is sent so transactions always log immediately as fresh slips at the bottom of chat.

## [3.11.0] - 2026-12-13

### Added
- **Interactive Guided 3-Step Transaction Flow (`src/handlers/drafts.ts`, `src/db/drafts.ts`, `src/ui/cards/draft.ts`)**:
  - Stateless D1-backed `tx_drafts` sessions (`migrations/0004_interactive_ui_and_pins.sql` + idempotent once-per-isolate `ensureSchema()` guard) guiding users through **Step 1: Amount** → **Step 2: Purpose** (type custom purpose or tap a 3×3 category chip) → **Step 3: Optional Payment Method** (`UPI` / `Cash` / `Card` or `Pocket` / `Pool`, with 1-tap `Skip · Save Default`), editing a single bot draft card in place and replacing it with the finalized slip + **Undo** button while keeping user text replies visible.
  - Dual-trigger support: start interactively via **`+ Record Expense`** buttons, bare **`/add`**, or sending a bare amount (`450`, `₹1.5k`, `500/-` via `parseBareAmountOnly`), alongside instant one-line entry (`450 petrol`, `/add 1200 dinner`).
- **Universal Auto-Updating Pinned Dashboards (`src/services/dashboard.ts`)**:
  - Live pinned dashboards across all 4 surfaces: **Private Bot DM** (`workspace_config.dm_chat_id` & `dm_dashboard_message_id`), **Supergroup `#Dashboard` topic**, every **`#Event` topic** (`events.dashboard_message_id`), and every linked **Event Group** (`event_mirrors.dashboard_message_id`).
  - New **`/dashboard`** command in DM, Supergroup topics, and Event Groups to summon & pin a fresh live dashboard from the end of chat with zero reliance on scrollback history; `/config` → **Re-pin Dashboards** syncs and re-pins all active surfaces at once.
- **Unified Bot DM, Supergroup & Event Group Interactions**:
  - Identical guided flow, `+ Record Expense`, `/add`, `/dashboard`, and interactive slip controls across DM, `#Event` topics, and linked Event Groups with clean server-side RBAC: **Event Manager** can edit/undo all entries directly inside Event Groups (syncing both chats atomically), while **Event Members** can record via guided flow (Collab mode) and **undo their own entries** while keeping 0 D1 writes on plain group banter.

### Changed
- **De-Cluttered Native Mobile Cards & Pure ASCII Progress Bars (`src/ui/html.ts`, `src/ui/keyboards.ts`, `src/ui/cards/`)**:
  - Replaced Telegram `<pre>` code-box tables (which rendered heavy gray `copy`-header boxes on mobile) in `swissTable` and `swissCategoryTable` with clean native HTML lines (`Label: <b>Value</b>` and `• Category — <b>₹...</b> <i>(N%)</i>`), reserving `<pre>` strictly for genuinely copyable `/report` summaries.
  - Switched `progressBar()` across all dashboards, drafts, alerts, and shareable reports to pure 7-bit ASCII meters (`[#####-----]`).
  - Compacted mobile button rows into ergonomic 2-column pairs on `configPanelKeyboard`, `dashboardKeyboard`, `startActiveKeyboard`, `periodSummaryKeyboard`, `personalSlipKeyboard`, `tripSlipOwnerKeyboard`, `tripSlipMirrorKeyboard`, `poolStatusKeyboard`, `settlementOverviewKeyboard`, and `mirrorActiveKeyboard`.
- Updated native Telegram `/` command menus (`OWNER_BOT_COMMANDS` and `EVENT_GROUP_BOT_COMMANDS`) with `/add` and `/dashboard`, and bumped Worker healthcheck to `Wayfare v3.11 Online`.

## [3.10.0] - 2026-12-13

### Added
- **Incremental Balance Credits (`/addbal`) & Pocket Deltas (`/pocket +amt | -amt`)**:
  - Dedicated `balance_credits` D1 ledger (`migrations/0003_balance_credits.sql` + idempotent once-per-isolate `ensureSchema()` guard in `src/db/balance.ts`) assigning auditable `BAL-XXXXXXXX` IDs that automatically increment `monthly_budgets.pocket_paise` and display a quiet `Top-ups (N)` row on the pinned Monthly Dashboard.
  - Deterministic parser (`src/domain/balance-parser.ts`) supporting `/addbal 5000 salary upi`, `/addbal 1200 refund`, `/addbal 2k freelance cash`, plus signed `/pocket +5000` / `/pocket -2000` deltas alongside `/pocket 25000` (with 1-tap `Method: UPI ↻`, `Undo`, Audit Log `Restore`, and `/restore BAL-XXXXXXXX`).
- **Linked Chat `/config` Settings Panel**:
  - Running bare `/config` when a workspace Supergroup is already linked opens a live **Linked Chat Config** panel displaying chat title, chat ID, topic readiness (`N / 5 Ready`), Dashboard pin status, and Split Nudges state, with 5 vertical one-tap controls: **Verify & Repair Topics**, **Re-pin Dashboard**, **Split Nudges: ON/OFF ↻**, **Sync Telegram `/` Menu**, and **Relink / Change Chat** (with 1-step `← Back to Config`).

### Changed
- **Flat 21-Command Telegram `/` Menu (`OWNER_BOT_COMMANDS`)**: Replaced `tone` with `addbal`, refreshed `pocket` and `config` descriptions, and updated the BotFather `/setcommands` copy-paste reference in `README.md`.
- Updated Worker healthcheck response to `Wayfare v3.10 Online`.

### Removed
- **Deprecated Tone Feature**: Completely removed `/tone`, `CB.TONE`, `toneSelectorKeyboard`, `renderToneSettingsCard`, `WorkspaceRepo.setTone`, and `src/ui/tones.ts`, locking Wayfare to clean minimal Swiss copy across all replies, topics, receipts, and nudges (legacy D1 `workspace_config.tone` column left safely untouched for zero-downtime compatibility).

## [3.9.0] - 2026-12-13

### Added
- **Unified Tap-to-Copy Entry Guide Cards (`renderCommandSyntaxCard`)**: Tapping any parameterized command bare from Telegram's `/` menu (or sending invalid arguments)—including `/lent`, `/repaid`, `/pocket`, `/budget` (personal & event), `/deposit`, `/pool` / `/pool swap`, `/members` & `/member add|remove|merge`, `/remind`, `/restore`, and `/hardwipe`—now renders a clean 4-zone Swiss **Entry Guide** with exact syntax and tap-to-copy `<code>` examples.
- **Direct `/events` Command**: Lists active events immediately from any chat or topic so tapping any event opens its live `Event Status & Pool` card in one tap.
- **BotFather `/setcommands` Copy-Paste Reference**: Added the exact 21-command BotFather list in `README.md` matching `OWNER_BOT_COMMANDS`.

### Changed
- **Flat Telegram `/` Command Menu (`OWNER_BOT_COMMANDS`)**: Curated a clean 21-command flat list covering daily personal spends, IOUs, budgets, events, and preferences (added `/events`, removed nested `/menu` and `/settings`).
- **Simplified Inline Navigation (1-Step Back & Universal Undo Only)**: Restored flat `/start` (`Active Events`, `This Month Log`, `Help & Entry Guide`), simplified `/help` to a clean 1-step `Expand Full Command Guide` ↔ `← Quick Start` toggle, and removed multi-level nested Main Menu / Settings Hub trees while preserving all local 1-step Back trails, `/config` **Re-check Setup**, Dashboard **`Owed to You (N)`**, and every one-tap **Undo** button.
- Updated Worker healthcheck response to `Wayfare v3.9 Online`.

### Removed
- Removed nested `/menu`, `/settings`, `src/services/menu.ts`, and multi-hop `:m` / `:s` / `:a` callback origin state flags.

## [3.8.0] - 2026-12-13

### Added
- **Unified In-Place Main Menu Hub (`/menu`, `/start`)**: Live snapshot card showing monthly spend, open receivables (`Owed to You`), active events, workspace status, and voice/nudge preferences with 5 vertically stacked navigation buttons that edit cleanly in place across **Personal Spend** (`Today` / `This Week` / `This Month` / `Export CSV`), **Owed to You**, **Active Events → Pool → Members / Settlements**, **Settings & Setup**, and **Help & Commands**—with consistent `← Back` trails everywhere.
- **Two-Tier `/help` Command Reference**: `/help` now opens a scannable **Quick Start** card with syntax legend (`<required>` / `[optional]`) and core everyday examples, paired with an in-place **`Expand Full Command Guide`** button revealing all 25+ commands and syntaxes with **`← Quick Start`** and **`← Main Menu`** navigation (`/help full` opens the full guide directly).
- **Interactive Settings & Setup Hub (`/settings`)**: One-tap in-place controls for **Voice Tone** (with `← Settings` back navigation), live **Split Nudges ON/OFF** toggle, on-demand **Sync Telegram `/` Menu**, and **Setup & Permissions** guide—plus **`Re-check Setup`** on `/config` failure cards and **`Open Main Menu`** on `/config` ready cards.
- **Universal One-Tap Undo**: Added atomic 24-hour snapshot Undo buttons to `/repaid` repayments (supporting single-IOU and multi-IOU FIFO rollback via `restoreRepaymentSnapshots`) and personal `/pocket` & `/budget` (monthly and category) updates, alongside an automatic **`Owed to You (N)`** shortcut button on the pinned Monthly Dashboard whenever receivables are open.

### Changed
- Added `/menu` and `/settings` to `OWNER_BOT_COMMANDS` native Telegram slash-command autocomplete menu.
- Updated Worker healthcheck response to `Wayfare v3.8 Online`.

## [3.7.0] - 2026-12-13

### Added
- **Personal Money Lent & Receivables Tracker (`/lent`, `/owed`, `/repaid`)**:
  - Dedicated `personal_ious` D1 ledger (`migrations/0002_personal_ious.sql` + idempotent once-per-isolate `ensureSchema()` guard in `src/db/ious.ts`) so you can record anyone who owes you money without creating an event or distorting your monthly personal spend.
  - Natural-order deterministic parser (`src/domain/iou-parser.ts`) supporting `/lent Jo 1500 flight tickets`, `/lent @rahul 800 dinner cash`, `/repaid Jo 500` (FIFO partial repayment across oldest open IOUs), `/repaid Jo all`, and `/repaid IOU-XXXXXXXX 500`.
  - Swiss 4-zone editorial cards (`src/ui/cards/ious.ts`) with paginated 5-per-page `/owed` picker, per-person summary table, one-tap `Mark Repaid`, `Method: UPI ↻`, `Remind in Reminders`, `Undo`, and `Audit Log` `[ Restore ]` / `/restore IOU-XXXXXXXX`.
  - Quiet `Owed to You` row on the pinned Monthly Dashboard (shown only when open receivables exist) and native Telegram `/` autocomplete entries for `/lent`, `/owed`, and `/repaid` in `OWNER_BOT_COMMANDS`.

### Fixed
- **Cloudflare Workers D1 Deploy Error (`code: 10021`)**: Removed the placeholder `database_id` from `wrangler.toml` so Wrangler 4 automatically binds existing `wayfare-db` instances or auto-provisions a fresh D1 database during Git deploys and one-click **Deploy to Cloudflare** launches. Updated `scripts/cf-build.mjs` so local `npm run build` never mutates `wrangler.toml` while still supporting optional `D1_DATABASE_ID` overrides in CI.

### Changed
- Updated Worker healthcheck response to `Wayfare v3.7 Online`.

## [3.6.0] - 2026-12-13

### Added
- **One-Click "Deploy to Cloudflare" Button (`README.md`, `package.json`, `wrangler.toml`)**: Added the official `deploy.workers.cloudflare.com` button with automatic D1 database provisioning, binding-based remote SQL migrations (`wrangler d1 migrations apply DB --remote && wrangler deploy`), and inline `cloudflare.bindings` secret descriptions in `package.json`.
- **Built-In Swiss Minimalist `/setup` Webhook Console (`src/handlers/setup.ts`)**: Self-contained, zero-dependency browser console served directly from the Worker. Displays safe boolean environment readiness (`Configured` / `Missing`), authenticates `POST /setup` using constant-time SHA-256 verification of `TELEGRAM_WEBHOOK_SECRET` + same-origin checks + per-request nonce CSP, registers Telegram `setWebhook`, syncs native `/` command menus, and verifies live `getWebhookInfo` status with zero `curl` commands.
- **Telegram Webhook API Helpers (`src/services/telegram.ts`)**: Added `setWebhook()` and `getWebhookInfo()` methods alongside `verifySecretValue()` and `isSameOriginRequest()` security helpers (`src/services/security.ts`).

### Changed
- **Clean Open-Source Repository Root**: Hid internal AI agent rules folders (`.agent/`, `.agents/`, `AGENTS.md`) and stray uploaded screenshot assets (`public/assets/aistudio/`) via `.gitignore` and removed them from the tracked repository; removed hardcoded personal D1 UUID from `wrangler.toml`.
- Updated Worker healthcheck response to `Wayfare v3.6 Online`.

### Fixed
- **GitHub Actions CI (`.github/workflows/ci.yml`)**: Switched from lockfile-strict `npm ci` + `cache: npm` to `npm install --no-audit --no-fund` so CI passes reliably on repositories without a tracked `package-lock.json`.

## [3.5.0] - 2026-12-13

### Added
- **Native Telegram `/` command autocomplete menu (`src/config/commands.ts`, `TelegramClient.setMyCommands`)**: `/config` automatically registers scoped Telegram slash menus—the full Event Manager command menu for private DM & your private Forum Supergroup, and the streamlined 4-command Event Group menu (`/add`, `/pool`, `/settle`, `/report`) for linked Event Groups—and displays `Command Menu: Synced` on the setup ready card.
- **Quick navigation between Start, Pool, and Members**:
  - Configured `/start` now attaches `startActiveKeyboard()` with 3 ergonomic vertical actions (`Active Events`, `This Month Log`, `Command Reference`).
  - `Event Status` / `/pool` in Event Manager context now includes `[ Event Members ]` (`CB.NAV_MEMBERS`) to inspect Active Ledger & Unmapped Group Members in place with `[ ← Event Status | Refresh ]`, while direct `/members` preserves its clean single `[ Refresh ]` button and linked Event Groups never see the Event Manager-only `Event Members` button.
- **GitHub Actions CI (`.github/workflows/ci.yml`)**: Automated zero-secret pipeline running `npm run typecheck`, `npm test`, and `npm run build` on pushes to `main` and pull requests.
- **Flagship GitHub showcase README (`README.md`)**: Added GitHub Actions CI badge, zero-runtime-deps badge, Swiss Telegram card preview mockups (**See Wayfare in Action**), and a **Clean Modular Architecture** tree.

### Changed
- **Modularized Telegram UI cards (`src/ui/cards/`)**: Split the 1,233-line `src/ui/cards.ts` monolith into focused domain modules (`onboarding.ts`, `dashboard.ts`, `slips.ts`, `members.ts`, `pool.ts`, `settlements.ts`, `mirror.ts`, `system.ts`, `helpers.ts`, and `index.ts`).
- **Modularized slash commands (`src/handlers/commands/`)**: Split the 1,305-line `src/handlers/commands.ts` monolith into focused domain modules (`context.ts`, `personal.ts`, `members.ts`, `pool.ts`, `events.ts`, `event-group.ts`, `mirror-link.ts`, and `index.ts`).
- **Renamed legacy handler & test files**: Replaced `src/handlers/callbacks/trip.ts` → `event.ts`, `src/handlers/callbacks/kitty.ts` → `pool.ts`, and `tests/kitty-liquidity.test.ts` → `tests/pool-liquidity.test.ts` (zero runtime dependencies, zero D1 schema changes).
- **Complete private `/help` & blockquote cleanup**: Rebuilt `/help` into a single complete Event Manager command reference covering every active command and removed all standard purple `<blockquote>` boxes while preserving `<blockquote expandable>` strictly for long lists (`> 8` period entries or `> 6` pending transfers).
- Updated Worker healthcheck response to `Wayfare v3.5 Online`.

## [3.4.0] - 2026-12-13

### Added
- **Swiss-grade Telegram tabular formatting primitives (`src/ui/html.ts`)**: Added mobile-safe 30-character `<pre>` ledger grids (`swissTable`, `swissCategoryTable`, `truncateLabel`, `swissDivider`) so right-aligned `₹` amounts never wrap on Telegram mobile screens, plus upgraded `progressBar()` to architectural hairline meters (`━` / `─`).
- **Interactive Dashboard `[ Active Events (N) ]` drill-down**: Tapping `Active Events` now renders a tabular `Active Events` card paired with full-width event buttons (`activeEventsKeyboard`) that open any event's live `Event Status` card in place for one-tap access to Pool, Settlements, and Shareable Reports.
- **One-tap settlement clearance progress feedback**: Marking any settlement paid (`CB.PAY`) now queries remaining open transfers (`SettlementsRepo.countOpenForEvent`) and shows live clearance progress directly on the card (`"Event fully settled — zero transfers remaining."` with an `"All settled"` toast, or `"X transfer(s) remaining."`).

### Changed
- **Unified 4-zone Swiss editorial card redesign (`src/ui/cards.ts`)**: Redesigned the pinned Monthly Dashboard, Event Status / Pool card, Personal & Event Expense Slips, Deposit / Swap / Shortfall / Budget cards, Settlement Summary / Picker / Individual / Cleared cards, Mirror cards, Receipt captions, Wipe confirmations, and Monthly Digest around quiet headers, a single dominant focal figure, 30-char right-aligned tabular grids, auto-expandable `<blockquote expandable>` long lists, and quiet italic footers—with zero D1 schema changes and zero added runtime dependencies.
- Updated Worker healthcheck response to `Wayfare v3.4 Online`.

## [3.3.0] - 2026-12-13

### Added
- **Unmapped Group Members discovery in `/members`**: Tracks Telegram users who interact with bot commands, inline buttons, or receipt replies in linked Event Groups (`event_seen_users`, with 0 D1 writes on plain group banter) plus unmapped users from past events, displaying `@username - telegram_id` (with `- seen in #EventTag` provenance) directly inside `/members` for effortless manual `/member merge` linking.
- **Paginated `[ Settlements ]` drill-down picker**: Replaces multi-card dumps with an in-place paginated list of pending settlements (`5` per page) featuring `[ ← Prev ]`, a non-responsive `[ Page X / Y ]` indicator, `[ Next → ]` when multi-page, and `[ ← Summary ]`. Selecting any settlement replaces the picker in place with its Individual Settlement Card.
- **Explicit Rounding Dust display**: Surfaces non-zero equal-floor split remainders explicitly as **Rounding Dust** (`₹0.00 (Exact)` or `₹0.01 (Within ₹1.00 parity)`) on Settlement Summary cards and Shareable Reports.
- **Dual-synced Google Antigravity rules**: Mirrors project rules identically in both `.agent/rules/` and `.agents/rules/` alongside `AGENTS.md`.

### Changed
- **Cleaner Settlement Summary & Individual Cards**: Settlement Summary now opens the paginated `[ Settlements ]` picker without a `[ ← Back ]` (back to Pool) button; individual settlement cards keep 3 clean vertical actions (`[ Mark Paid · ₹... ]`, `[ Mute ]` / `[ Unmute ]`, `[ ← Settlements ]`) and restore the exact picker page after muting, clearing, or undoing.
- **Refined `/members` roster layout**: Displays `Active Ledger Members (N)`, `Unmapped Group Members (M)`, explicit virtual/linked command syntax hints, and `[ Refresh ]`.
- Updated Worker healthcheck response to `Wayfare v3.3 Online`.

### Removed
- Removed `[ Send to Event Group ]` button from individual settlement cards and `[ ← Back ]` from Settlement Summary.

## [3.2.0] - 2026-12-13

### Added
- **Upgraded `/members` & `/member` workflow**: Clean Event Members panel with `(Event Manager · Linked)`, `(Linked · alias)`, and `(Virtual · alias)` badges, command reference, and a single `[ Refresh ]` button. Supports names, `@usernames`, and numeric Telegram IDs across `/member add`, `/member remove` (soft-deactivates while keeping past ledger math intact), and `/member merge`.
- **Retroactive full-group expense splitting**: Adding new members to an active event with existing expenses prompts `[ Include in Previous Expenses ]` / `[ New Expenses Only ]`. Confirming re-splits only full-group expenses (`split_mode = 'ALL'`) while keeping custom partial splits (`@mentions` / `only:`) untouched.
- **Individual per-transfer settlement cards & Send to Event Group**: Redesigned Settlement Summary lists open transfers inline with a single `[ Send Settlement Cards ]` button. Tapping it posts one dedicated card per open transfer with `[ Mark Paid · ₹... ]`, `[ Send to Event Group ]`, and per-settlement `[ Mute ]` / `[ Unmute ]`.
- **Allowed small rounding parity**: Equal-floor splitting (`₹1,000 / 3 → ₹333.33` each) with small rounding parities up to `₹1.00` allowed cleanly during Min-Cash-Flow settlement while rejecting larger ledger discrepancies.
- **`/mirror` live `[ Test Connection ]` button**: Sends a diagnostic test card directly to the connected Event Group to verify bot delivery and permissions.

### Changed
- **Consolidated `Budget` & `Pool` terminology and commands**: Replaced `cap` → **Budget** and `kitty` → **Pool** across all UI cards, buttons, reports, parser keywords (`pool` / `from pool`), and docs. Inside `#Event` topics, `/budget <amount|±delta>` manages the event budget and `/pool [swap|atm|bank]` manages pool status and bucket swaps.
- **Per-settlement mute only**: Replaced event-level "Mute All" buttons with a dedicated `[ Mute ]` / `[ Unmute ]` toggle scoped strictly to each individual settlement (`settlements.is_muted`).
- Updated Worker healthcheck response to `Wayfare v3.2 Online`.

### Removed
- Removed legacy command and parser aliases `/cap`, `/inflate`, `/kitty`, and `#kitty`.
- Removed `[ Mute All ]` / `[ Mute #Tag ]` buttons from settlement and reminder cards.

## [3.1.0] - 2026-12-12

### Added
- **Mobile-first inline keyboard layout policy**: All 3-button and 4-button inline menus now stack vertically for comfortable mobile tapping; 2 short non-destructive buttons pair horizontally while long or destructive confirmation pairs stay vertical; pickers adapt automatically based on label length.
- **Category spend percentages**: Top Categories now display percentage share of total monthly spend in both the automated **Monthly Digest** and the live pinned **Monthly Dashboard** (plus Workers AI audit context).
- **Structured Soft Archive & Permanent Purge confirmations**: `/wipe` and `/hardwipe #Tag` now present itemized record counts (`Expense Records`, `Deposits`, `Swaps`, `Settlements`), total volume, recovery status, clear warnings, and a 60-second expiry footer.
- **Google Antigravity project rules**: Added root `AGENTS.md` and modular `.agents/rules/` (`architecture-and-workers.md`, `telegram-ui-and-terminology.md`, `security-and-releases.md`).
- **Open-source showcase & contributor kit**: Added `CHANGELOG.md`, `CONTRIBUTING.md`, GitHub bug/feature issue templates, and pull request template.
- **Automated UI regression tests**: Added Vitest assertions enforcing the 3–4 vertical button rule, structured wipe cards, category percentages, and unified Event terminology.

### Changed
- **Unified Event terminology**: Replaced user-facing `Trip`, `Admin` (event role), and `Custodian` copy with **Event**, **Event Group**, **Event Member**, and **Event Manager** across Telegram cards, buttons, voice lines, shareable reports, and documentation—with zero D1 schema or slash-command breaking changes.
- Updated Worker healthcheck response to `Wayfare v3.1 Online`.

## [3.0.0] - 2026-12-12

### Added
- Modular Cloudflare Workers + D1 + Workers AI v3.0 architecture (personal ledger, `#Event` forum topics, dual-bucket UPI/Cash kitty, min-cash-flow settlement, live-mirrored Event Groups, photo/PDF receipt archiving, audit trail with 1-tap restore, monthly digest & daily split reminder crons).
- Zero-secret Cloudflare Workers Builds CI pipeline (`keep_vars = true`, `workers_dev = true`, and `scripts/cf-build.mjs` injecting `D1_DATABASE_ID` from Build variables).
- Constant-time SHA-256 webhook verification with cross-runtime fallback for Vitest.

### Fixed
- Date-first middle-amount parsing (`20 nov 500 cab`, `20 nov cab 500`) while rejecting date-only inputs (`20 nov`).
- `/mirror <groupId>` fallback owner label handling.
- Deferred Collab Event Group submitter enrollment until Event Manager approval.
