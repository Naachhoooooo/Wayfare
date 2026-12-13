# Changelog

All notable changes to **Wayfare** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
