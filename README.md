<div align="center">

# 🧭 Wayfare

**A single-owner Telegram expense ledger and trip accountant that runs entirely on Cloudflare's free tier.**

Log spends in plain English. Split trips with friends. Settle up with the fewest possible transfers.

![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)
![D1](https://img.shields.io/badge/Database-D1%20(SQLite)-003B57?logo=sqlite&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Workers AI](https://img.shields.io/badge/Workers%20AI-Llama%203.1-blueviolet)
![Tests](https://img.shields.io/badge/tests-vitest-6E9F18?logo=vitest&logoColor=white)
![Cost](https://img.shields.io/badge/hosting%20cost-%240-success)

</div>

---

## ✨ What is Wayfare?

Wayfare turns a private Telegram Forum Supergroup into a personal finance workspace. Type `450 petrol` or `2 shawarma 240 cash` and it is parsed, categorized, and filed with zero external runtime dependencies.

For group trips, Wayfare maintains an integer double-entry ledger: a dual-bucket **UPI + Cash kitty**, virtual members for friends who aren't on Telegram, shortfall resolution, and a minimum-transfer settlement plan. Friends can follow along—or submit expenses for your approval—from a live-mirrored **Event Group**.

> Built for zero-cost serverless operation: one Cloudflare Worker, one D1 SQLite database, Workers AI monthly critique, and two cron triggers.

---

## 🚀 Features

### 💸 Personal Ledger & Dynamic Dashboard
- **Natural-language logging**: `1.5k shoes upi`, `2 shawarma 240 cash`, `yesterday 300 cab`, `20 nov 500 cab`, `🍕 650`.
- **Auto-categorization** across 9 categories tuned for Indian spending (`blinkit`, `kirana`, `rapido`, `jio recharge`, etc.) plus emoji hints.
- **Live pinned monthly dashboard**: monthly pocket (`/pocket`), spend cap (`/budget`), top categories, days left, and safe daily spend.
- **Category soft caps** with automatic 80% / 100% alerts in `Reminders`.
- **One-tap controls** on every slip: toggle `UPI ↻ Cash`, switch category from a 3×3 picker, undo, and restore from `Audit Log`.
- `/today`, `/month`, `/recent`, and RFC-4180 `/export` CSV downloads.
- **AI monthly digest**: concise 2-sentence audit powered by Workers AI (`@cf/meta/llama-3.1-8b-instruct-fp8-fast` with 70B fallback). Only aggregate numbers are sent to the model.

### 🏝️ Trips, Virtual Members & Dual-Bucket Kitty
- Create any `#Event` forum topic (e.g., `#Goa2026`) to spin up an isolated trip ledger automatically.
- **Virtual members**: `/member add Jo, Viz` — friends take part in splits without needing Telegram accounts.
- **Flexible splits**: `by:jo` or `@jo paid` (who paid), `@jo @viz` (partial split), `only:@jo @viz` (exclude payer).
- **Dual-bucket kitty**: separate **UPI Pool** and **Cash in Hand** tracking with `/deposit`, `/kitty swap`, `/kitty atm`, and `/kitty bank`.
- **Context-aware shortfall resolution**: if a kitty spend overdraws a bucket, Wayfare offers to split it atomically into the remaining kitty balance plus an out-of-pocket shortfall slip.
- **Min-cash-flow settlement**: compresses *N*-party debts into at most *N − 1* transfers with a strict ₹0.00 ledger parity verification.
- `/report` outputs a WhatsApp-ready `<pre>` summary; `/export` inside a trip exports trip CSV.

### 👥 Live-Mirrored Event Groups (`/mirror`)
- Link any regular group or supergroup to a trip using Telegram's native `[ Select Group ]` picker.
- **Read-Only mode**: friends view live mirrored slips, `/pool`, `/settle`, and `/report`.
- **Collab mode**: friends submit `/add 1200 dinner` or reply with receipts—held in **Pending Verification** until you tap **Confirm & Publish** (unapproved submitters are never enrolled as active trip members).
- Handles Telegram regular-group → supergroup `migrate_to_chat_id` upgrades automatically and unlinks cleanly if removed.
- Plain group banter is never parsed (keep **Group Privacy Mode ON** in BotFather).

### 🧾 Smart Receipts, Audit Trail & Safety Nets
- Photo and PDF receipts are **archived to `Receipts` before** deleting the original file from chat.
- Every mutation is logged to `Audit Log`, with 1-tap `[ Restore ]` buttons for undone expenses, deposits, swaps, and cap changes.
- Destructive operations (`/wipe`, `/hardwipe #Tag`, `/cap`) require single-use, owner-bound confirmation tokens.

---

## 🏗️ Architecture

```mermaid
flowchart TD
    TG[Telegram] -->|webhook POST| W[Cloudflare Worker<br/>src/index.ts]
    W --> V{Secret token<br/>valid?}
    V -- no --> X[401]
    V -- yes --> Z{Zone classifier}
    Z -- foreign chat --> D[Silently dropped<br/>0 DB writes]
    Z -- owner vault --> Z1[Zone 1: full access]
    Z -- active mirror --> Z2[Zone 2: limited access]
    Z1 & Z2 --> I[Idempotency claim<br/>processed_updates]
    I --> R{Router}
    R --> CMD[Commands]
    R --> EXP[Expense parser]
    R --> CB[Inline callbacks]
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
| Single owner | Every privileged path validates `OWNER_TELEGRAM_ID` (stored strictly as a Worker secret) |
| Unauthorized groups | If anyone other than the owner adds the bot to a group, it calls `leaveChat` immediately |
| Replay / duplicates | Atomic `INSERT OR IGNORE` on `update_id`, pruned after 48 hours |
| Confirmation tokens | Single-use, actor-bound TTL tokens consumed via atomic `DELETE ... RETURNING` |
| Injection safety | Parameterized D1 SQL queries only; every dynamic string HTML-escaped before sending |
| Zero secrets in Git | `keep_vars = true` + CI build-variable D1 injection keep public repositories 100% credential-free |

---

## ☁️ Deploy to Cloudflare Workers Free Tier via GitHub (Zero Secrets in Git)

Connect this repository directly to **Cloudflare Workers Builds** so every push to GitHub auto-deploys while **all secrets and database IDs live exclusively inside Cloudflare Worker Settings**.

### Step 1: Create Your Telegram Bot & Gather IDs
1. Message [@BotFather](https://t.me/BotFather) → `/newbot` and copy your **`TELEGRAM_BOT_TOKEN`**.
2. In BotFather → **Bot Settings**:
   - **Group Privacy**: keep **ENABLED** (prevents casual Event Group banter from hitting your Worker).
   - **Allow Groups**: keep **ENABLED**.
3. Get your numeric Telegram user ID (e.g., via [@userinfobot](https://t.me/userinfobot)) → this is your **`OWNER_TELEGRAM_ID`**.
4. Generate a random 32-byte webhook secret (e.g., `openssl rand -hex 32` or a password generator) → this is your **`TELEGRAM_WEBHOOK_SECRET`**.

### Step 2: Create the Cloudflare D1 Database (Free Tier)
1. Open the [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Storage & Databases → D1 SQL Database**.
2. Click **Create** → name it **`wayfare-db`** → click **Create**.
3. Copy the **Database ID** (UUID format `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`) from the database overview page.
4. Initialize the schema:
   - Open your `wayfare-db` database → **Console** tab.
   - Copy the full SQL from [`migrations/0001_v3_schema.sql`](migrations/0001_v3_schema.sql) and click **Execute** *(or run `npm run db:migrate:remote` locally via Wrangler)*.

### Step 3: Connect Your GitHub Repo to Cloudflare Workers
1. In the Cloudflare Dashboard, go to **Compute (Workers) → Workers & Pages → Create → Import a repository**.
2. Authorize GitHub and select your **`Wayfare`** repository.
3. Configure the build settings:
   - **Project / Worker name**: `wayfare`
   - **Production branch**: `main`
   - **Build command**: `npm run build`
   - **Deploy command**: `npx wrangler deploy`
4. Expand **Build variables** (under Build configuration) and add:
   - `D1_DATABASE_ID` = `<paste your wayfare-db UUID from Step 2>`
   - *(Optional)* `D1_DATABASE_NAME` = `wayfare-db` *(only needed if you chose a different D1 database name)*
   - *(Optional)* `CF_WORKER_NAME` = `<your worker name>` *(only needed if your Cloudflare Worker is not named `wayfare`)*
5. Click **Save and Deploy**.
   > During each GitHub deploy, `npm run build` typechecks the project and injects `D1_DATABASE_ID` into `wrangler.toml` inside the ephemeral build container—so your public GitHub repo never exposes your personal D1 UUID.

### Step 4: Configure Secrets in Worker Settings
1. Open your deployed Worker (`wayfare`) → **Settings → Variables and Secrets**.
2. Click **Add** and create the following **Encrypted Secrets** (select **Secret**, not Text):

| Name | Type | Value |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | **Secret** | Bot token from @BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | **Secret** | Your random hex secret string |
| `OWNER_TELEGRAM_ID` | **Secret** | Your numeric Telegram user ID |
| `AI_MODEL` *(optional)* | Text | `@cf/meta/llama-3.1-8b-instruct-fp8-fast` |

3. Click **Deploy** / **Save**. Because `wrangler.toml` sets `keep_vars = true`, future GitHub pushes will never overwrite these dashboard secrets.

### Step 5: Verify Health & Register the Telegram Webhook
1. Confirm `workers.dev` is enabled under **Settings → Domains & Routes**, then visit `https://wayfare.<your-subdomain>.workers.dev` in a browser — you should see `Wayfare v3.0 Online`.
2. Register the webhook with Telegram (replace placeholders with your values):

```bash
curl -F "url=https://wayfare.<your-subdomain>.workers.dev" \
     -F "secret_token=<YOUR_TELEGRAM_WEBHOOK_SECRET>" \
     -F 'allowed_updates=["message","callback_query","my_chat_member"]' \
     https://api.telegram.org/bot<YOUR_TELEGRAM_BOT_TOKEN>/setWebhook
```

### Step 6: Provision Your Private Telegram Workspace
1. Create a private Supergroup (just you + your bot) and turn **Topics ON** in Group Settings.
2. Promote your bot to Admin with **Manage Topics**, **Delete Messages**, and **Pin Messages**.
3. Send `/config` inside that Supergroup. Wayfare creates all 5 topics (**Dashboard**, **Personal**, **Receipts**, **Audit Log**, **Reminders**) and pins your live monthly dashboard automatically.

---

## 💻 Local Development & Testing

```bash
npm install
cp .dev.vars.example .dev.vars   # fill in your local test secrets (gitignored)
npm run typecheck
npm test
npm run dev
```

For manual CLI deployment instead of GitHub Workers Builds:
```bash
npm run db:migrate:remote
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put OWNER_TELEGRAM_ID
D1_DATABASE_ID=<your-uuid> npm run build && npm run deploy
```

---

## 💬 Usage Cheat Sheet

```text
450 petrol                      → personal expense, auto-categorized
2 shawarma 240 cash             → quantity-first phrasing, paid in cash
yesterday 300 cab               → backdated by 1 day
20 nov 500 cab                  → date-first phrasing

#Goa2026 1800 dinner by:jo      → trip expense paid by Jo, split across everyone
#Goa2026 900 fuel @jo @viz      → split between Jo, Viz, and payer
900 cab only:@jo @viz           → split exclusively between Jo and Viz
1200 hotel kitty cash           → paid from the trip cash kitty
```

| Command | Scope | Description |
|---|---|---|
| `/config` | Private Supergroup | Provision the 5 workspace topics and pin the live dashboard |
| `/pocket 25000` | Owner Vault | Set monthly pocket / income |
| `/budget 18000` · `/budget food 6000` | Owner Vault | Set monthly spend cap or category soft cap |
| `/today` · `/month` · `/recent` · `/export` | Owner Vault | Personal summaries and RFC-4180 CSV export |
| `/member add Jo, Viz` | `#Event` Topic | Add virtual trip members |
| `/deposit Jo 5000 [cash\|upi]` | `#Event` Topic | Record kitty contribution into UPI or Cash bucket |
| `/kitty atm 3000` · `/kitty bank 2000` | `#Event` Topic | Rebalance UPI ↔ Cash kitty buckets |
| `/cap 20000` · `/inflate 5000` | `#Event` Topic | Set or expand trip budget cap |
| `/pool` · `/settle` · `/report` | `#Event` / Mirror | Live pool liquidity, Min-Cash-Flow plan, WhatsApp-ready summary |
| `/mirror [collab]` | `#Event` Topic | Link or toggle live Event Group mirroring |
| `/add 1200 dinner` | Collab Event Group | Friend expense submission (held for admin approval) |
| `/remind 850 dinner` · `/reminders on\|off\|mute` | Owner Vault | Manual nudges and automated reminder controls |
| `/tone` | Owner Vault | Switch conversational voice: `MINIMAL`, `BOLD`, or `GENZ` |
| `/restore TX-XXXXXXXX` | Owner Vault | Restore undone expense, deposit, swap, or cap adjustment |
| `/wipe` · `/hardwipe #Tag` | `#Event` Topic | Archive or permanently purge a trip |

---

## 🛣️ Roadmap

- [x] Parser support for date-first middle amounts (`20 nov 500 cab`)
- [x] Fix `/mirror <groupId>` fallback owner label handling
- [x] Defer Collab submitter enrollment until owner approves the submission
- [x] Zero-secret Cloudflare Workers Builds CI setup (`keep_vars = true` + `D1_DATABASE_ID` build injection)
- [ ] Custom (unequal) split ratios
- [ ] Multi-currency trips

---

## 📄 License

Licensed under the [MIT License](LICENSE).
