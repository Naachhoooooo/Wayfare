// Shared D1-safe idempotent runtime schema upgrade helpers.
// Cloudflare Workers auto-deployed from GitHub do not run `wrangler d1 migrations apply`
// automatically; these helpers ensure columns and indexes exist safely on live D1
// without silently swallowing real SQL errors or poisoning per-isolate WeakSet caches.

export interface ColumnSpec {
  name: string;
  /** Plain SQLite column definition (never include inline `REFERENCES` in runtime ALTER TABLE). */
  definition: string;
}

const SAFE_IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function isDuplicateColumnError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /duplicate column name/i.test(msg);
}

export function isMissingColumnError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /no column named|has no column named|no such column/i.test(msg);
}

/**
 * Ensures all specified columns exist on `tableName` using Cloudflare D1-safe `ALTER TABLE` DDL.
 * - Uses quoted `PRAGMA table_info("...")` with case-insensitive matching when available.
 * - Falls back cleanly to direct `ALTER TABLE` if `PRAGMA table_info` fails or returns empty on D1.
 * - Ignores ONLY genuine "duplicate column name" races from concurrent Worker isolates.
 * - Rethrows any real database error so callers NEVER poison their `WeakSet<D1Database>` cache.
 */
export async function ensureColumns(
  db: D1Database,
  tableName: string,
  columns: readonly ColumnSpec[]
): Promise<void> {
  if (!SAFE_IDENT_RE.test(tableName)) {
    throw new Error(`Invalid table name: ${tableName}`);
  }
  if (columns.length === 0) return;

  let existing: Set<string> | null = null;
  try {
    const { results } = await db
      .prepare(`PRAGMA table_info("${tableName}")`)
      .all<{ name?: string }>();
    if (Array.isArray(results) && results.length > 0) {
      existing = new Set(
        results
          .map((r) => (typeof r?.name === "string" ? r.name.toLowerCase() : ""))
          .filter(Boolean)
      );
    }
  } catch {
    // Fallback to direct ALTER TABLE below (ignoring duplicate column name errors)
    existing = null;
  }

  const missing = existing
    ? columns.filter((col) => !existing!.has(col.name.toLowerCase()))
    : columns;
  if (missing.length === 0) return;

  for (const col of missing) {
    if (!SAFE_IDENT_RE.test(col.name)) {
      throw new Error(`Invalid column name: ${col.name}`);
    }
    try {
      await db
        .prepare(`ALTER TABLE "${tableName}" ADD COLUMN "${col.name}" ${col.definition}`)
        .run();
    } catch (err) {
      if (!isDuplicateColumnError(err)) {
        throw err;
      }
    }
  }
}
