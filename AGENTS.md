# Wayfare — Project Guide for AI Agents (Google Antigravity)

Wayfare is a single-owner personal expense ledger and live-mirrored **Event** accountant running on **Cloudflare Workers Free Tier**, **Cloudflare D1 (SQLite)**, and **Cloudflare Workers AI** with zero external runtime dependencies.

## Quick Commands

| Task | Command |
|---|---|
| Install dependencies | `npm install` |
| Typecheck (strict TS) | `npm run typecheck` |
| Run unit test suite (Vitest) | `npm test` |
| Build & validate CI config | `npm run build` |
| Local dev server (port 3000) | `npm run dev` |
| Apply D1 migrations locally | `npm run db:migrate:local` |
| Apply D1 migrations remotely | `npm run db:migrate:remote` |
| Deploy manually via Wrangler | `D1_DATABASE_ID=<uuid> npm run build && npm run deploy` |

## Mandatory Verification Before Finishing Any Change

1. Run `npm run typecheck` — must pass with 0 errors.
2. Run `npm test` — all Vitest suites (money, parser, min-cash-flow, pool liquidity, keyboards/HTML, security) must pass.
3. Run `npm run build` — verifies TypeScript compilation and `scripts/cf-build.mjs`.
4. Confirm zero secrets, bot tokens, Telegram IDs, or personal D1 UUIDs were introduced into tracked files.

## Workspace Rules (Auto-Loaded)

Detailed invariants are kept strictly in sync across both `.agent/rules/` and `.agents/rules/`:
- `architecture-and-workers.md` — Workers/D1 architecture, integer paise math, Rounding Dust parity, unmapped Event Group sighting rules, retroactive full-group splitting, and zone routing.
- `telegram-ui-and-terminology.md` — Swiss 4-zone card grammar, 30-char mobile `<pre>` tabular grids, hairline meters, inline keyboard layout policy (vertical stacking for 3–4 buttons), interactive Active Events picker, paginated Settlements picker, HTML escaping, per-settlement mute, and official **Event / Event Manager / Budget / Pool** terminology.
- `security-and-releases.md` — Zero-secret Git rules, auth/replay protections, and SemVer release checklist.
