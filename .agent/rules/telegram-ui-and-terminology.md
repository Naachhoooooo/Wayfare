# Telegram UI, Button Layout & Terminology Rules

## Inline Keyboard Layout Policy (Strict)
Every keyboard builder in `src/ui/keyboards.ts` MUST obey these mobile-first ergonomics rules:

1. **1 button**: Single full-width row.
2. **2 short non-destructive buttons** (each label `<= 16` characters): Side-by-side horizontal pair (e.g., `Method: UPI ↻ | Undo`, `Split Details | View Receipt`, `Undo | ← Settlements`, `Shareable Report | Refresh`).
3. **2 long (`> 16` chars) or destructive/confirmation buttons**: Always stack vertically (`Confirm Archive` above `Cancel`, `Permanently Purge` above `Cancel`, `Approve & Archive` above `Reject`, `Include in Previous Expenses` above `New Expenses Only`).
4. **3 or 4 buttons**: **ALWAYS stack vertically** (1 button per row). Never pack 3–4 buttons into horizontal rows.
5. **5+ buttons & paginated pickers**: Group cleanly by text length and priority — dynamic toggles full-width, short secondary controls paired, primary/destructive/back actions full-width. Paginated settlement pickers render 5 full-width transfer buttons per page, a compact horizontal pagination row (`← Prev` | non-responsive `Page X / Y` | `Next →`) only when multi-page, and a full-width `← Summary` row.
6. **Telegram 64-byte limit**: Every `callback_data` string MUST be strictly `<= 64` UTF-8 bytes (enforced by `tests/keyboards-and-html.test.ts`).

## Official User-Facing Terminology
Use consistent **Event**, **Budget**, and **Pool** terminology everywhere in Telegram messages, buttons, shareable reports, voice lines, and documentation:

| Avoid (Legacy) | Always Use |
|---|---|
| Trip / Trips | **Event / Events** |
| Trip Group / Group Chat (mirrored) | **Event Group** |
| Trip Member / Participant (user-facing) | **Event Member** |
| Trip Admin / Admin (event owner role) | **Event Manager** |
| Custodian / Accountant | **Event Manager** |
| Cap / Spend Cap / Target Cap / Inflate | **Budget / Spend Budget / Target Budget** |
| Kitty / Shared Kitty / `#kitty` | **Pool / Event Pool / `pool`** |
| Trip Shares / Trip Status / Trip Summary | **Event Shares / Event Status / Event Summary** |

*Exception*: When referring specifically to Telegram's own group permission UI (e.g., *"Bot is Admin"*, *"verify bot admin permissions"* in `/config`), keep Telegram's exact permission name for clarity.

## Key Panel & Card Standards (Swiss Minimalist Grammar)
- **4-Zone Editorial Grammar**: Every Telegram card follows a disciplined 4-zone layout:
  1. **Quiet Header**: `<b>Title</b> · <code>#Tag / Ref</code>`
  2. **Dominant Focal Anchor**: Single bold headline figure or state (e.g., `<b>₹18,450.00</b>  <i>of ₹25,000.00</i>` with sleek hairline meter `<code>━━━━━━━───</code>  73.8%` from `progressBar()`).
  3. **30-char Mobile-Safe Tabular Grid (`<pre>`) or Clean Indented Lists**: Use `swissTable()` and `swissCategoryTable()` (`SWISS_TABLE_WIDTH = 30`, automatic `truncateLabel()`) so right-aligned `₹` amounts never wrap on mobile Telegram screens. Never use standard `<blockquote>` boxes (Telegram tints them purple/accent); use `<blockquote expandable>` **strictly** for long collapsible lists (`> 6` pending transfers or `> 8` period entries).
  4. **Quiet Italic Footer**: Timestamps, remaining counts, or subtle next-step guidance. Zero decorative emoji noise.
- **Complete `/help` Reference (Event Manager Only)**: `/help` stays private to the Event Manager workspace and presents every active command and natural-language shortcut in one structured message (no legacy `/cap`, `/inflate`, or `/kitty` aliases).
- **HTML safety**: Always escape every dynamic string with `escapeHTML()` before interpolation; parse mode is `HTML`.
- **Data vs. Voice separation**: Keep financial slips, dashboards, settlement math, and reports strictly tone-free. Apply `/tone` (`MINIMAL`, `BOLD`, `GENZ`) only to conversational micro-copy (`src/ui/tones.ts`).
- **Top Categories percentages**: Always include spend percentage share (`Math.round((part / total) * 100)`) alongside amounts in both the Monthly Digest and live Monthly Dashboard via `swissCategoryTable()`, safely handling `total <= 0`.
- **Native Telegram `/` Command Menu**: `/config` syncs scoped menus via `syncTelegramCommandMenu()` (`OWNER_BOT_COMMANDS` for private DM, default, and owner supergroup chat scope; `EVENT_GROUP_BOT_COMMANDS` for `all_group_chats`). Never register legacy `/cap`, `/inflate`, or `/kitty` commands.
- **Quick Navigation (Start, Pool, Members)**: Configured `/start` attaches `startActiveKeyboard()` (3 vertical actions: `Active Events`, `This Month Log`, `Command Reference`). `Event Status` / `/pool` stacks 4 vertical buttons in Event Manager context (`Calculate Settlement`, `Event Members`, `Shareable Report`, `Refresh`) and 3 vertical buttons in linked Event Groups (`Calculate Settlement`, `Shareable Report`, `Refresh` — never leaking `Event Members` to Event Groups).
- **Interactive Active Events Picker**: Tapping `[ Active Events (N) ]` on the pinned Dashboard posts `renderActiveEventsCard()` paired with `activeEventsKeyboard()` so any active event opens its live `Event Status` card in place (`CB.NAV_POOL`).
- **Members panel (`/members`)**: Displays `Active Ledger Members (N)` (`Event Manager · Linked`, `Linked`, `Virtual Member`), `Unmapped Group Members (M)` (`@user - telegram_id` with optional `- seen in #EventTag`), the `Commands` block (`add`, `remove`, `merge`), and a single `[ Refresh ]` button when invoked via `/members` (or `[ ← Event Status | Refresh ]` when opened from `Event Status` via `CB.NAV_MEMBERS`).
- **Settlement Summary, Paginated Picker & Individual Cards**:
  - Settlement Summary shows **Rounding Dust**, inline pending transfers, and **no `← Back` (back to Pool) button**. In Event Manager context with pending transfers it stacks 3 vertical buttons: `[ Settlements ]`, `[ Shareable Report ]`, `[ Refresh ]`.
  - Tapping `[ Settlements ]` replaces the summary in place with a paginated pending transfer list (`5` per page, `← Prev` / non-responsive `Page X / Y` / `Next →` when multi-page, plus `← Summary`).
  - Tapping any transfer button replaces the picker in place with that transfer's Individual Settlement Card featuring 3 vertical buttons: `[ Mark Paid · ₹... ]`, `[ Mute ]` / `[ Unmute ]`, and `[ ← Settlements ]`. Never include `[ Send to Event Group ]` or `"Mute All"` buttons.
  - Marking a settlement paid renders `renderSplitDetailClearedCard()` with remaining open count feedback (`"Event fully settled — zero transfers remaining."` or `"X transfer(s) remaining."`) and an `"All settled"` toast when zero remain.
- **Shareable Report (`/report` / `[ Shareable Report ]`)**: Posts a clean tap-to-copy `<pre>` monospace Event Summary (with `[ Export Event CSV ]` in the Owner Vault).
- **Mirror panel (`/mirror`)**: When connected, displays 4 vertical buttons: `Mode ↻`, `Post Live Summary`, `Test Connection`, and `Unlink & Leave Group`.
- **Wipe confirmations**: Soft Archive (`/wipe`) and Permanent Purge (`/hardwipe`) must list affected record counts (`Expense Records`, `Deposits`, `Swaps`, `Settlements`), total volume, recovery status, expiry countdown (`Expires in 60 Seconds`), and vertical `[ Confirm ... ]` / `[ Cancel ]` buttons.
