<div align="center">

# 🧭 Wayfare

**A single-owner personal expense ledger and live-mirrored event accountant that runs entirely on Cloudflare's free tier.**

Log daily spends in plain English. Manage group events, dual-bucket pools, and live Event Groups. Settle up with the fewest possible transfers—entirely inside Telegram with a Swiss minimalist interface.

[![CI](https://github.com/Naachhoooooo/Wayfare/actions/workflows/ci.yml/badge.svg)](https://github.com/Naachhoooooo/Wayfare/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-3.5.0-0ea5e9)](CHANGELOG.md)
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

> Built for **$0/month** serverless operation: one Cloudflare Worker, one D1 SQLite database, Workers AI monthly critique, and two cron triggers.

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
- **Swiss-grade live pinned monthly dashboard**: editorial 4-zone Telegram cards with hairline meters (`━━━━━━━───`), mobile-safe 30-char right-aligned `<pre>` tabular ledgers, monthly pocket (`/pocket`), spend budget (`/budget`), **Top Categories with spend share percentages**, interactive **`Active Events`** drill-down, days left, and safe daily spend.
- **Native Telegram `/` autocomplete menu & quick navigation**: `/config` automatically syncs separate Telegram command menus for private Event Manager chats and linked Event Groups via `setMyCommands`, while `/start` and `Event Status` provide one-tap navigation between **Active Events**, **This Month Log**, **Event Pool**, **Event Members**, **Settlements**, and **Command Reference**.
- **Category budgets** with automatic 80% / 100% alerts in `Reminders`.
- **Mobile-first inline controls**: ergonomic vertical button stacks for 3–4 button menus, one-tap `UPI ↻ Cash` method toggles, 3×3 category picker, undo, and 1-tap restore from `Audit Log`.
- `/today`, `/month`, `/recent`, `/help` (complete private command reference), and RFC-4180 `/export` CSV downloads.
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
├── index.ts                  # Worker entrypoint, security gate, zone classifier & crons
├── config/                   # Constants, callback prefixes, categories & Telegram slash menus
├── domain/                   # Pure integer-paise math: parser, splitter, min-cash-flow, reports
├── db/                       # Parameterized Cloudflare D1 SQLite repositories
├── services/                 # Telegram Bot API client, SHA-256 security, Workers AI & audit
├── handlers/
│   ├── commands/             # Domain-split slash commands (personal, members, pool, events, group)
│   └── callbacks/            # Inline button routers (event, pool, settlements, mirror, receipts, tx)
├── jobs/                     # Idempotent cron jobs (monthly digest & daily reminders)
└── ui/
    ├── cards/                # Domain-split Swiss editorial cards (dashboard, slips, pool, settlements…)
    ├── html.ts               # 30-char mobile tabular grid engine, hairline bars & HTML escaping
    ├── keyboards.ts          # Mobile-first vertical keyboard builders (<= 64B callback_data enforced)
    └── tones.ts              # Strictly separated conversational micro-copy (MINIMAL / BOLD / GENZ)
```

```mermaid
flowchart TD
    TG[Telegram] -->|webhook POST| W[Cloudflare Worker<br/>src/index.ts]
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
| Single Event Manager | Every privileged path validates `OWNER_TELEGRAM_ID` (stored strictly as a Worker secret) |
| Unauthorized groups | If anyone other than the Event Manager adds the bot to a group, it calls `leaveChat` immediately |
| Replay / duplicates | Atomic `INSERT OR IGNORE` on `update_id`, pruned after 48 hours |
| Confirmation tokens | Single-use, actor-bound TTL tokens consumed via atomic `DELETE ... RETURNING` |
| Injection safety | Parameterized D1 SQL queries only; every dynamic string HTML-escaped before sending |
| Zero secrets in Git | `keep_vars = true` + CI build-variable `D1_DATABASE_ID` injection keep public repos 100% credential-free |

---

## ☁️ Deploy to Cloudflare Workers Free Tier via GitHub

Connect this repository directly to **Cloudflare Workers Builds** so every push to `main` auto-deploys while **all secrets and database IDs live exclusively inside Cloudflare Worker Settings**.

### Step 1: Create Your Telegram Bot & Gather Credentials
1. Message [@BotFather](https://t.me/BotFather) → `/newbot` and copy your **`TELEGRAM_BOT_TOKEN`**.
2. In BotFather → **Bot Settings**:
   - **Group Privacy**: keep **ENABLED** (prevents casual Event Group banter from hitting your Worker).
   - **Allow Groups**: keep **ENABLED**.
3. Get your numeric Telegram user ID (e.g., via [@userinfobot](https://t.me/userinfobot)) → **`OWNER_TELEGRAM_ID`**.
4. Generate a random 32-byte webhook secret (`openssl rand -hex 32`) → **`TELEGRAM_WEBHOOK_SECRET`**.

### Step 2: Create the Cloudflare D1 Database (Free Tier)
1. Open the [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Storage & Databases → D1 SQL Database**.
2. Click **Create** → name it **`wayfare-db`** → click **Create**.
3. Copy the **Database ID** (UUID) from the database **Overview** page.
4. Initialize the schema:
   - Run `npm run db:migrate:remote` locally via Wrangler *(recommended)*, **or** run the statements in [`migrations/0001_v3_schema.sql`](migrations/0001_v3_schema.sql) via the D1 Console *(note: strip `--` comment lines if pasting into the single-line D1 Console editor)*.

### Step 3: Connect Your GitHub Repo to Cloudflare Workers
1. In Cloudflare Dashboard → **Compute (Workers) → Workers & Pages → Create → Import a repository**.
2. Authorize GitHub and select your **`Wayfare`** repository.
3. Configure **Settings → Build**:
   - **Worker name**: `wayfare` *(or set optional `CF_WORKER_NAME` build variable to match any custom Worker name)*
   - **Production branch**: `main`
   - **Build command**: `npm run build`
   - **Deploy command**: `npx wrangler deploy`
4. Under **Settings → Build → Build variables**, add:
   - `D1_DATABASE_ID` = `<your wayfare-db Database ID UUID>`
   - *(Optional)* `D1_DATABASE_NAME` = `wayfare-db`
   - *(Optional)* `CF_WORKER_NAME` = `<custom worker name>`
5. Click **Save and Deploy**.
   > During each GitHub deploy, `npm run build` typechecks the project and injects `D1_DATABASE_ID` into `wrangler.toml` inside the ephemeral build container—so your public GitHub repo never exposes personal IDs.

### Step 4: Configure Runtime Secrets & Enable `workers.dev`
1. Open your Worker (`wayfare`) → **Settings → Variables and Secrets** and add **Encrypted Secrets**:

| Name | Type | Value |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | **Secret** | Bot token from @BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | **Secret** | Your random hex secret string |
| `OWNER_TELEGRAM_ID` | **Secret** | Your numeric Telegram user ID |
| `AI_MODEL` *(optional)* | Text | `@cf/meta/llama-3.1-8b-instruct-fp8-fast` |

2. Under **Settings → Domains & Routes**, ensure **`workers.dev`** is **Enabled**.
   > Because `wrangler.toml` sets `keep_vars = true` and `workers_dev = true`, future GitHub pushes preserve your dashboard secrets and keep your URL live.

### Step 5: Verify Health & Register the Telegram Webhook
1. Open `https://wayfare.<your-subdomain>.workers.dev` — you should see `Wayfare v3.5 Online`.
2. Register the webhook with Telegram:

```bash
curl -F "url=https://wayfare.<your-subdomain>.workers.dev" \
     -F "secret_token=<YOUR_TELEGRAM_WEBHOOK_SECRET>" \
     -F 'allowed_updates=["message","callback_query","my_chat_member"]' \
     https://api.telegram.org/bot<YOUR_TELEGRAM_BOT_TOKEN>/setWebhook
```

### Step 6: Provision Your Private Telegram Workspace
1. Create a private Supergroup (just you + your bot) and enable **Topics** in Group Settings.
2. Promote your bot to Admin with **Manage Topics**, **Delete Messages**, and **Pin Messages**.
3. Send `/config` inside the Supergroup. Wayfare creates all 5 topics (**Dashboard**, **Personal**, **Receipts**, **Audit Log**, **Reminders**), pins your live monthly dashboard, and registers Telegram's native `/` command autocomplete menus automatically.

---

## 🤖 Local Development & Continuing in Google Antigravity

Wayfare ships with GitHub Actions CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) and native **Google Antigravity** project rules mirrored across both `.agent/rules/` and `.agents/rules/`:

- [`AGENTS.md`](AGENTS.md) — Root quick-start guide, commands, and verification checklist.
- [`.agent/rules/architecture-and-workers.md`](.agent/rules/architecture-and-workers.md) *(mirrored in `.agents/rules/`)* — Modular Workers/D1 architecture, integer-paise math, Rounding Dust parity, unmapped sightings, and command invariants.
- [`.agent/rules/telegram-ui-and-terminology.md`](.agent/rules/telegram-ui-and-terminology.md) *(mirrored in `.agents/rules/`)* — Swiss 4-zone cards, mobile-first button policy, native `/` command menu, quick Start/Pool/Members navigation, paginated Settlements picker, and unified terminology.
- [`.agent/rules/security-and-releases.md`](.agent/rules/security-and-releases.md) *(mirrored in `.agents/rules/`)* — Zero-secret Git rules and SemVer release checklist.

```bash
npm install
cp .dev.vars.example .dev.vars   # fill in your local test secrets (gitignored)
npm run typecheck
npm test
npm run dev                      # local Wrangler dev server on http://localhost:3000
```

Manual CLI deployment (alternative to GitHub Workers Builds):
```bash
npm run db:migrate:remote
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put OWNER_TELEGRAM_ID
D1_DATABASE_ID=<your-uuid> npm run build && npm run deploy
```

---

## 📦 Versioning & Releases

Wayfare follows [Semantic Versioning](https://semver.org/) and tracks all changes in [`CHANGELOG.md`](CHANGELOG.md).

```bash
# 1. Verify cleanly before tagging
npm run typecheck && npm test && npm run build

# 2. Tag and publish a GitHub release after pushing main
git tag -a v3.5.0 -m "Wayfare v3.5.0"
git push origin v3.5.0
```

Every push to `main` runs GitHub Actions CI and deploys automatically to Cloudflare Workers via Workers Builds; tagged releases provide clean version snapshots on GitHub.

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
| `/start` · `/help` | Owner Vault | Quick workspace launchpad and complete private command reference |
| `/config` | Private Supergroup | Provision the 5 workspace topics, pin the live dashboard, and sync Telegram `/` menus |
| `/pocket 25000` | Owner Vault | Set monthly pocket / income |
| `/budget 18000` · `/budget food 6000` | Personal Vault | Set monthly spend budget or category budget |
| `/today` · `/month` · `/recent` · `/export` | Owner Vault | Personal summaries and RFC-4180 CSV export |
| `/members` | `#Event` Topic | View Active Ledger Members & Unmapped Group Members with `[ Refresh ]` |
| `/member add Jo, @viz, 123456789` | `#Event` Topic | Add Event Members (prompts to re-split past full-group expenses) |
| `/member remove <username/virtual alias>` | `#Event` Topic | Soft-deactivate member while keeping past ledger math intact |
| `/member merge <virtual alias> <@user/id>` | `#Event` Topic | Merge duplicate members or link a virtual member to a Telegram user |
| `/deposit Jo 5000 [cash\|upi]` | `#Event` Topic | Record pool deposit into UPI or Cash bucket |
| `/pool` · `/status` · `/pool atm 3000` · `/pool bank 2000` · `/pool swap 3000 upi cash` | `#Event` Topic | View Event Status / Pool or rebalance UPI ↔ Cash buckets |
| `/budget 20000` · `/budget +5000` · `/budget -2000` | `#Event` Topic | Set or adjust the event target budget |
| `/settle` · `/report` | `#Event` / Event Group | Settlement Summary (with paginated `Settlements` picker & Rounding Dust) and tap-to-copy Event Summary |
| `/mirror [collab]` | `#Event` Topic | Link Event Group, toggle mode, post summary, or run `Test Connection` |
| `/add 1200 dinner` | Collab Event Group | Event Member expense submission (verified by Event Manager) |
| `/remind 850 dinner` · `/reminders on\|off` | Owner Vault | Manual nudges and global reminder toggle (mute individual transfers on each settlement card) |
| `/tone` | Owner Vault | Switch conversational voice: `MINIMAL`, `BOLD`, or `GENZ` |
| `/restore TX-XXXXXXXX` | Owner Vault | Restore undone expense, deposit, swap, or budget adjustment |
| `/wipe` · `/hardwipe #Tag` | `#Event` Topic | Archive or permanently purge an event |

---

## 🛣️ Roadmap

- [x] Parser support for date-first middle amounts (`20 nov 500 cab`)
- [x] Deferred Collab submitter enrollment until Event Manager approval
- [x] Zero-secret Cloudflare Workers Builds CI setup (`keep_vars = true` + `D1_DATABASE_ID` build injection)
- [x] Mobile-first inline keyboard standardization (vertical stacking for 3–4 button menus)
- [x] Unified **Event / Event Group / Event Member / Event Manager / Budget / Pool** terminology
- [x] Top Category spend share percentages in Monthly Digest and live Dashboard
- [x] Structured Soft Archive & Permanent Purge confirmation cards
- [x] Upgraded `/members` panel with **Unmapped Group Members** discovery (`add`, `remove`, `merge`) & retroactive full-group splitting
- [x] Equal-floor splitting with **Rounding Dust** & paginated **`Settlements`** picker (`5`/page, in-place settlement cards with `Mark Paid` and per-settlement `Mute`)
- [x] `/mirror` live **`Test Connection`** diagnostic button
- [x] Dual-synced Google Antigravity project rules (`AGENTS.md` + `.agent/rules/` + `.agents/rules/`) & open-source release kit
- [x] Swiss-grade minimalist Telegram UI redesign (4-zone editorial cards, 30-char right-aligned tabular `<pre>` ledgers, hairline meters, interactive Active Events drill-down, live settlement clearance progress)
- [x] Modularized codebase (`src/ui/cards/`, `src/handlers/commands/`), GitHub Actions CI, native Telegram `/` autocomplete menu (`setMyCommands`), and quick Start / Pool / Members navigation
- [ ] Custom (unequal) split ratios
- [ ] Multi-currency events

---

## 🤝 Contributing & License

Contributions, bug reports, and feature ideas are welcome! Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request.

Licensed under the [MIT License](LICENSE).
