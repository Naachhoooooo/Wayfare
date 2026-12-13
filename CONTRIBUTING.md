# Contributing to Wayfare

Thank you for contributing to **Wayfare**! Follow these guidelines to keep the codebase clean, fast, and safe for zero-cost Cloudflare Workers Free Tier deployments.

## Getting Started

1. Fork the repository and create a feature branch:
   ```bash
   git checkout -b feat/your-feature-name
   ```
2. Install dependencies and configure local secrets:
   ```bash
   npm install
   cp .dev.vars.example .dev.vars
   ```
3. Run the local dev server and test suite:
   ```bash
   npm run typecheck
   npm test
   npm run dev
   ```

## Project Rules & Conventions

If you use **Google Antigravity** or another AI coding agent, workspace rules are automatically loaded from `AGENTS.md` and `.agents/rules/`. Human contributors should follow the same standards:

- **Zero runtime npm dependencies**: Keep `dependencies` empty; use standard Web APIs and TypeScript strict mode.
- **Integer paise math only**: Never store or aggregate floating-point rupees; keep `₹0.00` settlement parity intact.
- **Inline button layout**:
  - Stack all **3-button and 4-button** keyboards vertically (1 button per row).
  - Keep **2 short non-destructive buttons** (`<= 16` chars each) side-by-side horizontally; stack long or destructive confirmation pairs vertically.
  - Keep every `callback_data` payload strictly `<= 64` UTF-8 bytes.
- **Terminology**: Use **Event**, **Event Group**, **Event Member**, and **Event Manager** in all user-facing text and docs (keep existing slash commands unchanged).
- **Zero secrets in Git**: Never commit `.dev.vars`, bot tokens, webhook secrets, Telegram IDs, or personal Cloudflare D1 database UUIDs.

## Pull Request Checklist

Before opening a PR, verify:
- [ ] `npm run typecheck` passes with zero errors
- [ ] `npm test` passes (and includes tests for any new parser, ledger, security, or UI behavior)
- [ ] `npm run build` succeeds
- [ ] `CHANGELOG.md` updated under the next release heading (if user-facing)
- [ ] No secrets, personal IDs, or temporary files are staged
