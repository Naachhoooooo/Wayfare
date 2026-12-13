<div align="center">

# 🧭 Wayfare

**A single-owner personal expense ledger and live-mirrored event accountant that runs entirely on Cloudflare's free tier.**

Log daily spends in plain English. Manage group events, dual-bucket pools, and live Event Groups. Settle up with the fewest possible transfers—entirely inside Telegram with a Swiss minimalist interface.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Naachhoooooo/Wayfare)

[![CI](https://github.com/Naachhoooooo/Wayfare/actions/workflows/ci.yml/badge.svg)](https://github.com/Naachhoooooo/Wayfare/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-3.10.0-0ea5e9)](CHANGELOG.md)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![D1 SQLite](https://img.shields.io/badge/Database-D1%20(SQLite)-003B57?logo=sqlite&logoColor=white)](https://developers.cloudflare.com/d1/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![Workers AI](https://img.shields.io/badge/Workers%20AI-Llama%203.1-blueviolet)](https://developers.cloudflare.com/workers-ai/)
[![Vitest](https://img.shields.io/badge/tests-vitest-6E9F18?logo=vitest&logoColor=white)](tests/)
[![Zero Runtime Deps](https://img.shields.io/badge/runtime%20deps-0-10b981)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-success)](LICENSE)

</div>

---

## ✨ What is Wayfare?

Wayfare turns a private Telegram Forum Supergroup into a fast, zero-bloat personal finance and group accounting workspace. Drop `450 petrol` or `2 shawarma 240 cash` and Wayfare parses, categorizes, and updates your pinned monthly dashboard with **zero external runtime npm dependencies**.

For shared occasions—trips, dinners, concerts, or outings—create any `#Event` forum topic (e.g., `#Goa2026`). Wayfare acts as your integer-paise double-entry accountant with you as the **Event Manager**: tracking a dual-bucket **UPI + Cash Pool**, virtual and Telegram-linked **Event Members**, atomic shortfall splits, minimum-transfer settlements with one-tap clearance cards, and optional live-mirrored **Event Groups** where friends follow along or submit expenses for your approval.

> Built for **$0/month** serverless operation: one Cloudflare Worker, one D1 SQLite database, Workers AI monthly critique, built-in `/setup` webhook registration, and two cron triggers.

---

## ☁️ One-Click Deploy to Cloudflare Workers (Free Tier)

Deploy your own private Wayfare instance in under 2 minutes—no terminal, no manual SQL, and no `curl` commands required.

### Step 1: Prepare 3 Telegram Values
1. Message [@BotFather](https://t.me/BotFather) → `/newbot` and copy your **`TELEGRAM_BOT_TOKEN`**.
   - In BotFather → **Bot Settings**, keep **Group Privacy** = **ENABLED** and **Allow Groups** = **ENABLED**.
2. Get your numeric Telegram user ID (e.g., via [@userinfobot](https://t.me/userinfobot)) → **`OWNER_TELEGRAM_ID`**.
3. Pick any strong random string (e.g. `openssl rand -hex 32` or a password generator) → **`TELEGRAM_WEBHOOK_SECRET`**.

### Step 2: Click Deploy to Cloudflare
<p>
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/Naachhoooooo/Wayfare">
    <img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" />
  </a>
</p>

Cloudflare's free-tier wizard automatically:
1. Clones Wayfare into your GitHub account.
2. Provisions a fresh **Cloudflare D1 SQLite** database (`DB` binding).
3. Prompts you for **`TELEGRAM_BOT_TOKEN`**, **`TELEGRAM_WEBHOOK_SECRET`**, and **`OWNER_TELEGRAM_ID`** (stored securely as encrypted Worker secrets).
4. Applies D1 SQL migrations automatically (`npm run deploy`) and publishes your Worker at `https://<your-worker>.workers.dev`.

### Step 3: One-Click Webhook Registration (`/setup`)
1. Open **`https://<your-worker>.workers.dev/setup`** in your browser.
2. Confirm all 4 readiness checks show **Configured**.
3. Enter your **`TELEGRAM_WEBHOOK_SECRET`** and click **Register Webhook & Sync Menu**.
   - Wayfare automatically registers your HTTPS Telegram webhook (with `secret_token` protection) and syncs Telegram's native `/` autocomplete menus.

### Step 4: Provision Your Private Telegram Workspace
1. Create a private Supergroup (just you + your bot) and enable **Topics** in Group Settings.
2. Promote your bot to Admin with **Manage Topics**, **Delete Messages**, and **Pin Messages**.
3. Send **`/config`** inside the Supergroup. Wayfare creates all 5 topics (**Dashboard**, **Personal**, **Receipts**, **Audit Log**, **Reminders**), pins your live monthly dashboard, and registers your full Event Manager `/` command menu.

<details>
<summary><strong>Manual CLI / Local Development Setup (Optional)</strong></summary>

```bash
npm install
cp .dev.vars.example .dev.vars   # fill in your local test secrets (gitignored)
npm run typecheck
npm test
npm run dev                      # local Wrangler dev server on http://localhost:3000
```

Deploy manually from CLI (Wrangler 4 binds or auto-provisions `wayfare-db` automatically):
```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put OWNER_TELEGRAM_ID
npm run deploy
```

Then visit `https://<your-worker>.workers.dev/setup` to register the webhook in one click.

</details>

---

## 📱 See Wayfare in Action

Every Wayfare card follows a disciplined 4-zone Swiss editorial layout: quiet header, single focal anchor, mobile-safe 30-character right-aligned tabular ledger (`<pre>`), and subtle italic footer—with native Telegram `/` autocomplete commands and ergonomic mobile buttons.

<table>
<tr>
<td width="50%" valign="top">

**Live Pinned Monthly Dashboard**

```text
Monthly Dashboard · Nov 2026

₹18,450.00  of ₹25,000.00
━━━━━━━───  73.8%

Personal (24)      ₹14,250.00
Event Shares (2)    ₹4,200.00
─────────────────────────────
Remaining           ₹6,550.00
Pocket Left        ₹16,550.00
Safe / Day            ₹655.00

Top Categories
Food          42%   ₹5,985.00
Transport     26%   ₹3,705.00
Groceries     18%   ₹2,565.00

10 days left · 2 active events
```
`[ This Month ]` · `[ Active Events (2) ]` · `[ Export CSV ]` · `[ Refresh ]`

</td>
<td width="50%" valign="top">

**Event Status & Dual-Bucket Pool**

```text
Event Status · #Goa2026

₹14,800.00  of ₹20,000.00
━━━━━━━───  74.0%

Event Manager         @nachoo
Members                     4
─────────────────────────────
Total Deposited    ₹15,000.00
UPI Pool            ₹4,200.00
Cash in Hand        ₹1,000.00
Pool Available      ₹5,200.00

Use /deposit or /pool swap to rebalance.
```
`[ Calculate Settlement ]` · `[ Event Members ]` · `[ Shareable Report ]` · `[ Refresh ]`

</td>
</tr>
<tr>
<td width="50%" valign="top">

**Event Members + Unmapped Discovery**

```text
Event Members · #Goa2026

Active Ledger Members (3)
• @nachoo (Event Manager · Linked)
• Joseph (Virtual Member)
• Viz (Virtual Member)

Unmapped Group Members (1)
• @joseph - 123456789 - seen in #Goa2026

Commands
• /member add name (virtual member)
• /member add @username/telegram-id
• /member remove <alias>
• /member merge <alias> <@user/id>
```
`[ ← Event Status | Refresh ]`

</td>
<td width="50%" valign="top">

**One-Tap Paginated Settlements**

```text
Settlement · SET-77B2D4M9

₹2,400.00
Viz → @nachoo

Event                #Goa2026
Status                   Open
Reminders              Active

Event Manager confirms payment below.
```
`[ Mark Paid · ₹2,400.00 ]` · `[ Mute ]` · `[ ← Settlements ]`

</td>
</tr>
</table>

---

## 🚀 Features

### 💸 Personal Ledger & Dynamic Dashboard
- **Natural-language logging**: `1.5k shoes upi`, `2 shawarma 240 cash`, `yesterday 300 cab`, `20 nov 500 cab`, `🍕 650`.
- **Auto-categorization** across 9 categories tuned for everyday Indian spending (`blinkit`, `kirana`, `rapido`, `jio recharge`, etc.) plus emoji hints.
- **Swiss-grade live pinned monthly dashboard**: editorial 4-zone Telegram cards with hairline meters (`━━━━━━━───`), mobile-safe 30-char right-aligned `<pre>` tabular ledgers, incremental balance top-ups (`/addbal`), monthly pocket & deltas (`/pocket 25000`, `/pocket +5000`, `/pocket -2000`), spend budget (`/budget`), **Top Categories with spend share percentages**, interactive **`Active Events`** drill-down, days left, and safe daily spend.
- **Linked Chat `/config` Settings Panel**: Once provisioned, running `/config` opens a live control panel for your linked Supergroup with 5 vertical one-tap actions—**Verify & Repair Topics**, **Re-pin Dashboard**, **Split Nudges ON/OFF**, **Sync Telegram `/` Menu**, and **Relink / Change Chat** (with 1-step `← Back to Config`).
- **Flat Telegram `/` command menu & tap-to-copy Entry Guides**: Every feature is directly reachable from Telegram's native `/` menu (21 curated daily, balance, IOU, and event commands—zero deep nested menus). Tapping any parameterized command bare (`/addbal`, `/lent`, `/repaid`, `/pocket`, `/budget`, `/deposit`, `/member add`, `/remind`, `/restore`, `/hardwipe`) returns a Swiss **Entry Guide** card with exact syntax and tap-to-copy `<code>` examples.
- **Two-tier `/help` & universal Undo**: `/help` opens a scannable **Quick Start** entry guide with a single 1-step **`Expand Full Command Guide`** ↔ **`← Quick Start`** toggle, while local 1-step Back trails and one-tap **Undo** stay intact across expenses, balance credits, deposits, swaps, event & personal budgets, `/repaid` repayments, and settlements.
- **Personal Money Lent & IOUs (`/lent`, `/owed`, `/repaid`)**: Track anyone who owes you money separately from your monthly personal spend—with FIFO partial repayments, paginated one-tap `Mark Repaid` cards, `Remind in Reminders`, `Audit Log` restore, and an automatic `Owed to You` row + shortcut button on your pinned Monthly Dashboard whenever receivables are open.
- **Mobile-first inline controls**: ergonomic vertical button stacks for 3–4 button menus, one-tap `UPI ↻ Cash` method toggles, 3×3 category picker, undo, and 1-tap restore from `Audit Log`.
- `/today`, `/month`, `/events`, `/help` (entry quick-start & full command guide), and RFC-4180 `/export` CSV downloads.
- **AI monthly digest**: automated monthly summary with **Top Categories percentages** and a concise 2-sentence audit powered by Workers AI (`@cf/meta/llama-3.1-8b-instruct-fp8-fast` with 70B fallback). Only aggregate totals are sent to the model.

### 🗓️ Events, Event Members & Dual-Bucket Pool
- Create any `#Event` forum topic (e.g., `#Goa2026`, `#FridayDinner`) to spin up an isolated event ledger automatically.
- **Event Manager, Active Ledger Members & Unmapped Group Members (`/members`)**: Live member roster (also reachable directly from `Event Status` via `[ Event Members ]`) that surfaces unmapped Telegram users seen in the linked Event Group or past events (`@user - telegram_id - seen in #Event`) for fast manual linking via `/member add`, `/member remove` (soft-deactivates while preserving past ledger math), and `/member merge`.
- **Retroactive full-group splitting**: When adding a new member to an event with existing expenses, Wayfare asks whether they should bear previous **full-group** expenses while keeping custom partial splits (`@mentions` / `only:`) untouched.
- **Flexible splits**: `by:jo` or `@jo paid` (who paid), `@jo @viz` (partial split), `only:@jo @viz` (exclude payer).
- **Dual-bucket Event Pool**: separate **UPI Pool** and **Cash in Hand** tracking with `/deposit`, `/pool`, `/pool swap`, `/pool atm`, and `/pool bank`, plus `/budget <amount>` / `/budget +<delta>` / `/budget -<delta>` for the event budget.
- **Context-aware shortfall resolution**: if a pool spend overdraws a bucket, Wayfare splits it atomically into the remaining pool balance plus an out-of-pocket shortfall slip.
- **Equal-floor splitting, Rounding Dust & One-Tap Paginated Settlements**: Equal floor shares (`₹1,000 / 3 → ₹333.33` each) with explicit **Rounding Dust** (`<= ₹1.00` allowed parity). Tap **`[ Settlements ]`** on the Settlement Summary to browse pending transfers (`5` per page with `← Prev`, `Page X / Y`, and `Next →`), tap any transfer to open its tabular card in place, and clear it with **`[ Mark Paid ]`** (showing live remaining transfer count or `"All settled"`) or per-settlement **`[ Mute ]`** / **`[ Unmute ]`**.
- `/report` outputs a WhatsApp-ready tap-to-copy `<pre>` Event Summary; `/export` inside an event exports event CSV.

### 👥 Live-Mirrored Event Groups (`/mirror`)
- Link any regular group or supergroup to an event via Telegram's native `[ Select Event Group ]` picker.
- **Read-Only mode**: Event Members view live mirrored slips, `/pool`, `/settle`, and `/report` while only the **Event Manager** logs.
- **Collab mode**: Event Members submit `/add 1200 dinner` or reply with receipts—held in **Pending Verification** until the **Event Manager** taps **Confirm & Publish** (unapproved submitters are never enrolled as active event members).
- **Built-in `[ Test Connection ]` button** in `/mirror` to send a live diagnostic card to the connected Event Group and verify bot delivery permissions.
- Handles Telegram regular-group → supergroup `migrate_to_chat_id` upgrades automatically and unlinks cleanly if removed.
- Plain group banter is ignored with zero D1 writes (keep **Group Privacy Mode ON** in BotFather).

### 🧾 Smart Receipts, Audit Trail & Clear Wipe Confirmations
- Photo and PDF receipts are **archived to `Receipts` before** deleting the original file from chat.
- Every mutation is logged to `Audit Log`, with 1-tap `[ Restore ]` buttons for undone expenses, deposits, swaps, and budget changes.
- **High-clarity Archive & Purge confirmations**: `/wipe` (reversible archive) and `/hardwipe #Tag` (permanent purge) display exact affected counts (`Expense Records`, `Deposits`, `Swaps`, `Settlements`), total volume, recovery status, and a 60-second single-use confirmation gate.

---

## 🏗️ Clean Modular Architecture

Wayfare has **zero external runtime npm dependencies** and separates pure domain math, D1 persistence, Telegram rendering, and routing into small, readable domain modules:

```text
src/
├── index.ts                  # Worker entrypoint, /setup router, security gate & crons
├── config/                   # Constants, callback prefixes, categories & Telegram slash menus
├── domain/                   # Pure integer-paise math: parser, splitter, min-cash-flow, reports
├── db/                       # Parameterized Cloudflare D1 SQLite repositories
├── services/                 # Telegram Bot API client, SHA-256 security, Workers AI & audit
├── handlers/
│   ├── setup.ts              # Built-in Swiss /setup webhook registration console
│   ├── commands/             # Domain-split slash commands (personal, members, pool, events, group)
│   └── callbacks/            # Inline button routers (event, pool, settlements, mirror, receipts, tx)
├── jobs/                     # Idempotent cron jobs (monthly digest & daily reminders)
└── ui/
    ├── cards/                # Domain-split Swiss editorial cards (dashboard, slips, pool, settlements…)
    ├── html.ts               # 30-char mobile tabular grid engine, hairline bars & HTML escaping
    └── keyboards.ts          # Mobile-first vertical keyboard builders (<= 64B callback_data enforced)
```

```mermaid
flowchart TD
    B[Browser] -->|GET/POST /setup| S[Authenticated Setup Console<br/>src/handlers/setup.ts]
    S -->|setWebhook| TG[Telegram]
    TG -->|webhook POST /| W[Cloudflare Worker<br/>src/index.ts]
    W --> V{Secret token<br/>valid?}
    V -- no --> X[401]
    V -- yes --> Z{Zone classifier}
    Z -- foreign chat --> D[Silently dropped<br/>0 DB writes]
    Z -- owner vault --> Z1[Zone 1: Event Manager]
    Z -- active mirror --> Z2[Zone 2: Event Group]
    Z1 & Z2 --> I[Idempotency claim<br/>processed_updates]
    I --> R{Router}
    R --> CMD[Commands<br/>handlers/commands/]
    R --> EXP[Expense parser]
    R --> CB[Inline callbacks<br/>handlers/callbacks/]
    R --> RCP[Receipts]
    CMD & EXP & CB & RCP --> DOM[Pure domain logic<br/>parser · splitter · min-cash-flow]
    CMD & EXP & CB & RCP --> REPO[(D1 repositories<br/>src/db/*.ts)]
    CRON[Cron triggers] --> J[Monthly digest · Daily reminders]
    J --> AI[Workers AI]
    J --> REPO
```

### Security Model

| Control | Implementation |
|---|---|
| Webhook authenticity | `X-Telegram-Bot-Api-Secret-Token` verified via SHA-256 + constant-time comparison (fails closed) |
| Protected `/setup` console | Same-origin enforced `POST /setup` verified with constant-time SHA-256 `TELEGRAM_WEBHOOK_SECRET`, per-request nonce CSP, `Cache-Control: no-store`, and zero credential exposure |
| Single Event Manager | Every privileged path validates `OWNER_TELEGRAM_ID` (stored strictly as a Worker secret) |
| Unauthorized groups | If anyone other than the Event Manager adds the bot to a group, it calls `leaveChat` immediately |
| Replay / duplicates | Atomic `INSERT OR IGNORE` on `update_id`, pruned after 48 hours |
| Confirmation tokens | Single-use, actor-bound TTL tokens consumed via atomic `DELETE ... RETURNING` |
| Injection safety | Parameterized D1 SQL queries only; every dynamic string HTML-escaped before sending |
| Zero secrets in Git | Credential-free `wrangler.toml` with `keep_vars = true` + one-click D1 auto-provisioning |

---

## 💬 Usage Cheat Sheet

```text
450 petrol                      → personal expense, auto-categorized
2 shawarma 240 cash             → quantity-first phrasing, paid in cash
yesterday 300 cab               → backdated by 1 day
20 nov 500 cab                  → date-first phrasing

#Goa2026 1800 dinner by:jo      → event expense paid by Jo, split across everyone
#Goa2026 900 fuel @jo @viz      → split between Jo, Viz, and payer
900 cab only:@jo @viz           → split exclusively between Jo and Viz
1200 hotel pool cash            → paid from the event cash pool
```

| Command | Scope | Description |
|---|---|---|
| `/start` · `/help [full]` | Owner Vault | Workspace status launchpad and two-tier Quick Start ↔ Full Command Guide |
| `/config [supergroup_id]` | Owner Vault | Clean 2×2 Settings panel (verify topics, re-pin dashboards, reminders settings, relink chat) or initial provisioning |
| `/track [new <name> [budget]]` | Owner Vault | Long-history Personal Trackers (Doctor, Advocate, Home…) via `/track` folders or solo `#Topic`s |
| `/addbal 5000 salary [upi\|cash\|card]` | Owner Vault | Add money / top-up personal balance with `BAL-` audit ID, `Method ↻`, and `Undo` |
| `/pocket 25000` · `/pocket +5000` · `/pocket -2000` | Owner Vault | Set or adjust monthly pocket / income (tap bare for Entry Guide) |
| `/budget 18000` · `/budget food 6000` | Personal Vault | Set monthly spend budget or category budget (tap bare for Entry Guide) |
| `/today` · `/month` · `/export` | Owner Vault | Personal summaries (`Today` / `This Week` / `This Month`) and RFC-4180 CSV export |
| `/lent Jo 1500 flight tickets [cash\|upi]` | Owner Vault | Record money someone owes you (separate from monthly spend) |
| `/owed [person]` · `/repaid Jo 500` | Owner Vault | Person-grouped open receivables, one-tap repayment, or FIFO partial repayments |
| `/events` | Owner Vault | List active events and jump straight into any event's live Status & Pool card |
| `/members` | `#Event` Topic | View Active Ledger Members & Unmapped Group Members with `[ Refresh ]` |
| `/member add Jo, @viz, 123456789` | `#Event` Topic | Add Event Members (prompts to re-split past full-group expenses) |
| `/member remove <username/virtual alias>` | `#Event` Topic | Soft-deactivate member while keeping past ledger math intact |
| `/member merge <virtual alias> <@user/id>` | `#Event` Topic | Merge duplicate members or link a virtual member to a Telegram user |
| `/deposit Jo 5000 [cash\|upi]` | `#Event` Topic | Record pool deposit into UPI or Cash bucket |
| `/pool` · `/status` · `/pool atm 3000` · `/pool bank 2000` · `/pool swap 3000 upi cash` | `#Event` Topic | View Event Status / Pool or rebalance UPI ↔ Cash buckets |
| `/budget 20000` · `/budget +5000` · `/budget -2000` | `#Event` / `#Tracker` | Set or adjust the event or personal tracker target budget |
| `/settle` · `/report` | `#Event` / Event Group | Settlement Summary (with paginated `Settlements` picker & Rounding Dust) and tap-to-copy Event Summary |
| `/mirror [collab]` | `#Event` Topic | Link Event Group, toggle mode, post summary, or run `Test Connection` |
| `/add [1200 dinner]` | DM / `#Event` / `#Tracker` / Group | Guided 3-step expense wizard (Amount → Purpose → Method) or instant one-liner |
| `/dashboard` | DM / `#Event` / `#Tracker` / Group | Refresh & pin the live solid-block progress dashboard in the current chat or topic |
| `/remind 850 dinner` · `/reminders [daily\|3d\|weekly\|off]` | Owner Vault | Manual reminders and configurable periodic reminder settings (pinnable in `#Reminders`) |
| `/restore TX-XXXXXXXX` | Owner Vault | Restore undone `TX-`, `BAL-`, `DEP-`, `SWP-`, `ADJ-`, or `IOU-` record |
| `/wipe` · `/hardwipe #Tag` | `#Event` Topic | Archive or permanently purge an event |

<details>
<summary><strong>BotFather <code>/setcommands</code> Copy-Paste List (Manual Menu Setup)</strong></summary>

Wayfare never overwrites your Telegram menu automatically. Paste the list below into `@BotFather` → `/setcommands` to configure or customize your `/` menu at any time:

```text
add - Record an expense (guided or one-line)
dashboard - Refresh & pin live dashboard here
track - Long-history personal trackers (Doctor, etc.)
today - Today's personal spend
month - Current month personal log
lent - Record money someone owes you
owed - View who owes you money
repaid - Log partial or full IOU repayment
addbal - Add money to your personal balance
pocket - Set or adjust monthly pocket (+amt/-amt)
budget - Set monthly, category, event, or tracker budget
events - List active events & open live pools
pool - Event status, pool & UPI/Cash swaps
members - Manage Event Members & link users
deposit - Record an Event Pool deposit
settle - Settlement Summary & pending transfers
report - Tap-to-copy Event Summary
mirror - Link or manage Event Group chat
export - Download monthly, tracker, or event CSV
remind - Post a manual reminder
reminders - Periodic reminders & schedule settings
restore - Restore an undone record by ID
help - Entry quick-start & full command guide
config - Settings, topics & reminders
```

</details>

---

## 📦 Versioning & Releases

Wayfare follows [Semantic Versioning](https://semver.org/) and tracks all changes in [`CHANGELOG.md`](CHANGELOG.md).

```bash
npm run typecheck && npm test && npm run build
git tag -a v3.12.0 -m "Wayfare v3.12.0"
git push origin v3.12.0
```

---

## 🤝 Contributing & License

Contributions, bug reports, and feature ideas are welcome! Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request.

Licensed under the [MIT License](LICENSE).
