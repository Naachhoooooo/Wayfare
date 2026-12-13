# Changelog

All notable changes to **Wayfare** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
