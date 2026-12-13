# Telegram UI, Button Layout & Terminology Rules

## Inline Keyboard Layout Policy (Strict)
Every keyboard builder in `src/ui/keyboards.ts` MUST obey these mobile-first ergonomics rules:

1. **1 button**: Single full-width row.
2. **2 short non-destructive buttons** (each label `<= 16` characters): Side-by-side horizontal pair (e.g., `Method: UPI ↻ | Undo`, `Split Details | View Receipt`, `Undo | ← Back`).
3. **2 long (`> 16` chars) or destructive/confirmation buttons**: Always stack vertically (`Confirm Archive` above `Cancel`, `Permanently Purge` above `Cancel`, `Approve & Archive` above `Reject`, `Include in Previous Expenses` above `New Expenses Only`).
4. **3 or 4 buttons**: **ALWAYS stack vertically** (1 button per row). Never pack 3–4 buttons into horizontal rows.
5. **5+ buttons**: Group cleanly by text length and priority — dynamic toggles full-width, short secondary controls paired, primary/destructive/back actions full-width. Pickers (e.g. members) fall back to 1-column if any label exceeds 16 chars; category picker uses a 3×3 grid + full-width `← Back`.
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

## Key Panel & Card Standards
- **HTML safety**: Always escape every dynamic string with `escapeHTML()` before interpolation; parse mode is `HTML`.
- **Data vs. Voice separation**: Keep financial slips, dashboards, settlement math, and reports strictly tone-free. Apply `/tone` (`MINIMAL`, `BOLD`, `GENZ`) only to conversational micro-copy (`src/ui/tones.ts`).
- **Top Categories percentages**: Always include spend percentage share (`Math.round((part / total) * 100)`) alongside amounts in both the Monthly Digest and live Monthly Dashboard, safely handling `total <= 0`.
- **Members panel (`/members`)**: Displays `Active Members (N)` with `(Event Manager · Linked)`, `(Linked · alias)`, or `(Virtual · alias)`, followed by the `Commands` reference (`add`, `remove`, `merge`), and a single `[ Refresh ]` button.
- **Settlement Summary & Individual Cards**: Settlement Summary lists all open transfers inline with a `[ Send Settlement Cards ]` button. Tapping it posts one dedicated card per open transfer with 3 vertical buttons: `[ Mark Paid · ₹... ]`, `[ Send to Event Group ]`, and `[ Mute ]` / `[ Unmute ]`. Never include a "Mute All" button anywhere.
- **Mirror panel (`/mirror`)**: When connected, displays 4 vertical buttons: `Mode ↻`, `Post Live Summary`, `Test Connection`, and `Unlink & Leave Group`.
- **Wipe confirmations**: Soft Archive (`/wipe`) and Permanent Purge (`/hardwipe`) must list affected record counts (`Expense Records`, `Deposits`, `Swaps`, `Settlements`), total volume, recovery status, expiry countdown (`Expires in 60 Seconds`), and vertical `[ Confirm ... ]` / `[ Cancel ]` buttons.
