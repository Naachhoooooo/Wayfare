# Architecture & Cloudflare Workers Invariants

## Runtime & Platform Constraints
- **Target**: Cloudflare Workers Free Tier (`src/index.ts`), Cloudflare D1 (`DB` binding), Cloudflare Workers AI (`AI` binding).
- **Zero runtime npm dependencies**: Keep `dependencies` empty; use standard Web Crypto, `fetch`, and TypeScript strict mode (`devDependencies` only).
- **Cron triggers**: Monthly Digest (`0 0 1 * *` UTC) and Daily Split Reminders (`0 9 * * *` UTC), both idempotent via `job_runs` / reminder state.

## Money & Ledger Invariants
- **Integer paise only**: Every monetary value stored in D1 or passed through domain calculators MUST be an integer in paise (`₹1.00 = 100`). Never store or sum floating-point rupees.
- **Deterministic penny-exact splitting**: Remainders are allocated deterministically (`src/domain/splitter.ts`) so split sums equal the transaction amount to the exact paise.
- **₹0.00 ledger parity**: Min-cash-flow settlement (`src/domain/mincashflow.ts`) must reconcile all member balances and kitty custody liabilities with zero drift.
- **Double-entry kitty**: Track `UPI` and `CASH` pools separately; shortfall splits and swaps must execute atomically.

## Zone Isolation & Zero-Write Foreign Drop
- **Zone 1 (Owner Private Vault)**: Owner DM or configured private Forum Supergroup (`OWNER_TELEGRAM_ID` verified). Full logging and mutation access.
- **Zone 2 (Linked Event Groups)**: Active mirror chats in `event_mirrors`. Slashless banter MUST be dropped silently before burning a D1 write on `processed_updates`.
- **Foreign chats**: Drop silently with 0 D1 writes; auto-leave unauthorized groups via `leaveChat`.

## Zero-Downtime Compatibility
- **Do not break live production data or active inline buttons**: Keep existing D1 table/column names (`events`, `custodian_participant_id`, etc.) and `CB.*` callback data prefixes stable unless writing an explicit, additive migration (`migrations/0002_*.sql`).
- **Keep slash commands stable**: Never rename or remove existing commands (`/config`, `/pocket`, `/budget`, `/member`, `/deposit`, `/kitty`, `/cap`, `/inflate`, `/pool`, `/settle`, `/report`, `/mirror`, `/add`, `/wipe`, `/hardwipe`, `/restore`, `/tone`, `/reminders`, `/remind`, `/export`).
