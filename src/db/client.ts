import {
  AUDIT_LOG_RETENTION_DAYS,
  PROCESSED_UPDATE_RETENTION_HOURS,
} from "../config/constants";

export type IdPrefix =
  | "TX"
  | "DEP"
  | "SWP"
  | "ADJ"
  | "SET"
  | "ACT"
  | "MIR"
  | "IOU"
  | "BAL"
  | "DFT"
  | "LDP"
  | "LNT";

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 32 chars -> 32^8 ≈ 1.1 trillion IDs

export function generateShortId(prefix: IdPrefix): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let suffix = "";
  for (let i = 0; i < bytes.length; i++) {
    suffix += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `${prefix}-${suffix}`;
}

export async function claimUpdateId(db: D1Database, updateId: number): Promise<boolean> {
  const res = await db
    .prepare("INSERT OR IGNORE INTO processed_updates (update_id) VALUES (?)")
    .bind(updateId)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

export async function claimJobRun(db: D1Database, jobKey: string): Promise<boolean> {
  const res = await db
    .prepare("INSERT OR IGNORE INTO job_runs (job_key) VALUES (?)")
    .bind(jobKey)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

export async function pruneOperationalTables(db: D1Database): Promise<void> {
  const nowSec = Math.floor(Date.now() / 1000);
  await db.batch([
    db
      .prepare("DELETE FROM processed_updates WHERE created_at < datetime('now', ?)")
      .bind(`-${PROCESSED_UPDATE_RETENTION_HOURS} hours`),
    db
      .prepare("DELETE FROM pending_actions WHERE expires_at < ?")
      .bind(nowSec),
    db
      .prepare("DELETE FROM audit_logs WHERE created_at < datetime('now', ?)")
      .bind(`-${AUDIT_LOG_RETENTION_DAYS} days`),
  ]);
  await db
    .prepare("DELETE FROM tx_drafts WHERE expires_at < ?")
    .bind(nowSec)
    .run()
    .catch(() => {});
}
