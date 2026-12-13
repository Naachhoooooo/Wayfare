# Security, Secrets & Release Rules

## Zero Secrets in Git
- Never commit `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `OWNER_TELEGRAM_ID`, personal chat/topic IDs, or real Cloudflare D1 database UUIDs.
- Keep `wrangler.toml` configured with:
  - `database_id = "REPLACE_WITH_YOUR_D1_DATABASE_ID"` (injected ephemerally during CI by `scripts/cf-build.mjs` via the `D1_DATABASE_ID` Cloudflare Build variable).
  - `keep_vars = true` (preserves Cloudflare Dashboard runtime secrets across Git pushes).
  - `workers_dev = true` (keeps the `*.workers.dev` route enabled).
- Local secrets belong strictly in `.dev.vars` (gitignored; mirror variable names in `.dev.vars.example` and `.env.example`).

## Runtime Security Invariants
- **Webhook verification**: Always verify `X-Telegram-Bot-Api-Secret-Token` via SHA-256 + constant-time comparison (`src/services/security.ts`). Fail closed if secret is unset.
- **Single-owner authorization**: Every mutating command, callback, budget change, archive, purge, settlement clearance, and Collab approval MUST validate `isOwner(env, actorId)`.
- **Collab safety**: Unapproved `/add` submitters in Collab Event Groups must stay `is_active = 0` until the Event Manager taps **Confirm & Publish**.
- **Confirmation gates**: Destructive actions (`/wipe`, `/hardwipe`, `/budget` in `#Event`) require single-use, actor-bound TTL tokens consumed atomically via `DELETE ... RETURNING`.
- **Parameterized SQL**: Never interpolate untrusted input into D1 SQL strings; always use `.bind(...)`.

## Versioning & Release Checklist (SemVer)
When cutting a new release (e.g., `v3.5.0`):
1. Bump `"version"` in `package.json` and the healthcheck banner in `src/index.ts`.
2. Add a dated release section to `CHANGELOG.md` (Added / Changed / Fixed / Removed).
3. Keep `.agent/rules/` and `.agents/rules/` strictly in sync alongside `AGENTS.md`.
4. Ensure `README.md` commands, architecture, and deploy steps match current behavior.
5. Run `npm run typecheck && npm test && npm run build` (mirrored automatically by `.github/workflows/ci.yml`).
6. Commit with a clear conventional message (`feat:`, `fix:`, `docs:`, `chore:`), push to `main` (auto-deploys via Cloudflare Workers Builds), and create an annotated Git tag + GitHub Release (`git tag -a vX.Y.Z -m "Wayfare vX.Y.Z" && git push origin vX.Y.Z`).
