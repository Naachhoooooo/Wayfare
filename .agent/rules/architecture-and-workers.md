# Architecture & Cloudflare Workers Invariants

## Runtime & Platform Constraints
- **Target**: Cloudflare Workers Free Tier (`src/index.ts`), Cloudflare D1 (`DB` binding), Cloudflare Workers AI (`AI` binding).
- **Zero runtime npm dependencies**: Keep `dependencies` empty; use standard Web Crypto, `fetch`, and TypeScript strict mode (`devDependencies` only).
- **Cron triggers**: Monthly Digest (`0 0 1 * *` UTC) and Daily Split Reminders (`0 9 * * *` UTC), both idempotent via `job_runs` / reminder state.

## Money & Ledger Invariants
- **Integer paise only**: Every monetary value stored in D1 or passed through domain calculators MUST be an integer in paise (`₹1.00 = 100`). Never store or sum floating-point rupees.
- **Equal-floor splitting with Rounding Dust (Option B)**: `splitEvenlyPaise` (`src/domain/splitter.ts`) assigns strictly equal floored shares (`1000 / 3 → ₹333.33` each). `computeMinCashFlow` (`src/domain/mincashflow.ts`) tolerates small rounding parity up to `DEFAULT_ALLOWED_PARITY_PAISE` (`₹1.00`) while rejecting larger ledger discrepancies, and surfaces the remainder explicitly as **Rounding Dust**.
- **Full-group vs. custom split preservation**: Every event transaction persists `split_mode` (`ALL` vs `CUSTOM`). When a newly added Event Member opts into bearing previous expenses, ONLY `split_mode = 'ALL'` expenses are re-split—custom partial splits (`@mentions` / `only:`) stay untouched.
- **Soft-deactivation on member removal**: `/member remove` sets `is_active = 0` so past expenses, deposits, and ledger balances remain intact.
- **Double-entry Event Pool**: Track `UPI` and `CASH` pool buckets separately; shortfall splits and `/pool swap|atm|bank` transfers execute atomically.

## Zone Isolation, Sightings & Zero-Write Foreign Drop
- **Zone 1 (Owner Private Vault)**: Owner DM or configured private Forum Supergroup (`OWNER_TELEGRAM_ID` verified). Full logging and mutation access.
- **Zone 2 (Linked Event Groups)**: Active mirror chats in `event_mirrors`. Slashless banter MUST be dropped silently before burning a D1 write on `processed_updates`.
- **Unmapped Group Member sightings (`event_seen_users`)**: Only actionable Event Group updates (commands, inline callbacks, receipt replies) upsert `users` and `event_seen_users` (`0` writes on plain banter). `/members` surfaces unmapped users seen in the current Event Group plus past events so the Event Manager can link them cleanly despite Telegram Bot Privacy Mode.
- **Foreign chats**: Drop silently with 0 D1 writes; auto-leave unauthorized groups via `leaveChat`.

## Commands, Modularity & Schema Hygiene
- **Modular domain layout**: Keep Telegram cards domain-split in `src/ui/cards/`, slash commands in `src/handlers/commands/`, callback routers in `src/handlers/callbacks/` (`event.ts`, `pool.ts`, `settlements.ts`, `mirror.ts`, `receipts.ts`, `settings.ts`, `tx.ts`), and native Telegram slash-command menus in `src/config/commands.ts`.
- **Canonical command set**: `/start`, `/help`, `/config`, `/pocket`, `/budget` (personal & `#Event`), `/member` / `/members` (`add`, `remove`, `merge`), `/deposit`, `/pool` (`swap`, `atm`, `bank`), `/status`, `/settle`, `/report`, `/mirror`, `/add`, `/wipe`, `/hardwipe`, `/restore`, `/tone`, `/reminders`, `/remind`, `/export`.
- **Removed legacy aliases**: Do NOT re-introduce `/cap`, `/inflate`, `/kitty`, or `#kitty`. Use `/budget` and `/pool` (`pool` / `from pool` in natural text).
- **Per-settlement mute**: Muting is strictly per settlement row (`settlements.is_muted`)—never add a "Mute All" button.
- **Dual-synced Antigravity rules**: Always keep `.agent/rules/` and `.agents/rules/` strictly identical alongside `AGENTS.md`.
