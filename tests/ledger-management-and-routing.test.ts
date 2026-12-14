import { describe, expect, it, vi } from "vitest";
import { CB } from "../src/config/constants";
import { ActionsRepo } from "../src/db/actions";
import { handleTrackerCallbacks, handleLedgerPromptTextReply } from "../src/handlers/callbacks/trackers";
import { handleTxCallbacks } from "../src/handlers/callbacks/tx";
import { handleDraftCallbacks } from "../src/handlers/drafts";
import { parseLedgerBudgetInput } from "../src/services/ledger-routing";
import {
  PersonalTrackerRecord,
  TxDraftRecord,
  UserRecord,
  WorkspaceConfig,
} from "../src/types/domain";
import { Env } from "../src/types/env";
import { TelegramClient } from "../src/services/telegram";
import { TelegramCallbackQuery, TelegramMessage } from "../src/types/telegram";

interface MockTxRow {
  id: string;
  event_id: number | null;
  tracker_id: number | null;
  paid_by_participant_id: number | null;
  created_by_user_id: number;
  payment_source: "PERSONAL" | "KITTY";
  payment_method: "UPI" | "CASH" | "CARD";
  amount_paise: number;
  category: string;
  description: string;
  is_personal: number;
  split_mode: string;
  expense_date: string;
  approval_status: string;
  parent_tx_id: string | null;
  receipt_file_id: string | null;
  receipt_kind: string | null;
  receipt_topic_msg_id: number | null;
  mirror_receipt_msg_id: number | null;
  source_chat_id: string | null;
  source_thread_id: number | null;
  source_message_id: number | null;
  mirror_message_id: number | null;
  is_active: number;
  created_at: string;
}

interface MockPendingAction {
  token: string;
  action_type: string;
  actor_telegram_id: number;
  payload_json: string;
  expires_at: number;
}

function createLedgerMockD1() {
  let nextTrackerId = 1;
  const trackers = new Map<number, PersonalTrackerRecord>();
  const transactions = new Map<string, MockTxRow>();
  const drafts = new Map<string, TxDraftRecord>();
  const pendingActions = new Map<string, MockPendingAction>();

  const fullTxColumns = [
    "id",
    "event_id",
    "tracker_id",
    "paid_by_participant_id",
    "created_by_user_id",
    "payment_source",
    "payment_method",
    "amount_paise",
    "category",
    "description",
    "is_personal",
    "split_mode",
    "expense_date",
    "approval_status",
    "parent_tx_id",
    "receipt_file_id",
    "receipt_kind",
    "receipt_topic_msg_id",
    "mirror_receipt_msg_id",
    "source_chat_id",
    "source_thread_id",
    "source_message_id",
    "mirror_message_id",
    "is_active",
  ];
  const fullDraftColumns = [
    "token",
    "chat_id",
    "thread_id",
    "actor_telegram_id",
    "scope",
    "event_id",
    "tracker_id",
    "step",
    "amount_paise",
    "purpose",
    "category",
    "payment_source",
    "payment_method",
    "already_paid",
    "draft_message_id",
    "expires_at",
  ];

  function addTracker(init: Partial<PersonalTrackerRecord> & { tag: string; name: string }): PersonalTrackerRecord {
    const id = init.id ?? nextTrackerId++;
    if (id >= nextTrackerId) nextTrackerId = id + 1;
    const row: PersonalTrackerRecord = {
      id,
      tag: init.tag,
      name: init.name,
      thread_id: init.thread_id ?? null,
      dashboard_message_id: init.dashboard_message_id ?? null,
      target_budget_paise: init.target_budget_paise ?? 0,
      include_in_monthly: init.include_in_monthly ?? 1,
      status: init.status ?? "ACTIVE",
      created_at: init.created_at ?? "2026-12-01 09:00:00",
      updated_at: init.updated_at ?? "2026-12-01 09:00:00",
    };
    trackers.set(id, row);
    return row;
  }

  function addTx(init: Partial<MockTxRow> & { id: string; amount_paise: number; description: string }): MockTxRow {
    const row: MockTxRow = {
      id: init.id,
      event_id: init.event_id ?? null,
      tracker_id: init.tracker_id ?? null,
      paid_by_participant_id: null,
      created_by_user_id: init.created_by_user_id ?? 1,
      payment_source: init.payment_source ?? "PERSONAL",
      payment_method: init.payment_method ?? "UPI",
      amount_paise: init.amount_paise,
      category: init.category ?? "Health",
      description: init.description,
      is_personal: init.is_personal ?? 1,
      split_mode: init.split_mode ?? "FULL",
      expense_date: init.expense_date ?? "2026-12-13",
      approval_status: init.approval_status ?? "APPROVED",
      parent_tx_id: null,
      receipt_file_id: null,
      receipt_kind: null,
      receipt_topic_msg_id: null,
      mirror_receipt_msg_id: null,
      source_chat_id: init.source_chat_id ?? "555000",
      source_thread_id: init.source_thread_id ?? null,
      source_message_id: init.source_message_id ?? 777,
      mirror_message_id: init.mirror_message_id ?? null,
      is_active: init.is_active ?? 1,
      created_at: init.created_at ?? "2026-12-13 10:00:00",
    };
    transactions.set(row.id, row);
    return row;
  }

  function trackerOverviewRows(status: "ACTIVE" | "ARCHIVED") {
    return [...trackers.values()]
      .filter((t) => t.status === status)
      .map((t) => {
        const txs = [...transactions.values()].filter(
          (tx) => tx.tracker_id === t.id && tx.is_active === 1 && tx.approval_status === "APPROVED"
        );
        const total_paise = txs.reduce((acc, tx) => acc + tx.amount_paise, 0);
        const dates = txs.map((tx) => tx.expense_date).sort();
        return {
          ...t,
          total_paise,
          entry_count: txs.length,
          last_entry_date: dates.length > 0 ? dates[dates.length - 1] : null,
        };
      });
  }

  async function execSql(
    rawSql: string,
    bindings: unknown[]
  ): Promise<{ rows?: Record<string, unknown>[]; changes?: number; last_row_id?: number }> {
    const sql = rawSql.trim().replace(/\s+/g, " ");

    const pragmaMatch = /^PRAGMA table_info\("?([a-zA-Z0-9_]+)"?\)$/i.exec(sql);
    if (pragmaMatch) {
      const cols =
        pragmaMatch[1] === "transactions"
          ? fullTxColumns
          : pragmaMatch[1] === "tx_drafts"
            ? fullDraftColumns
            : [];
      return { rows: cols.map((name) => ({ name })) };
    }

    if (/^CREATE (?:TABLE|INDEX|UNIQUE INDEX)|^ALTER TABLE/i.test(sql)) {
      return { changes: 0 };
    }

    // personal_trackers queries (v4.2.0 batched & unified)
    if (/^SELECT \* FROM personal_trackers WHERE status = \?/i.test(sql)) {
      const status = String(bindings[0]) as "ACTIVE" | "ARCHIVED";
      const list = [...trackers.values()].filter((t) => t.status === status);
      return { rows: list.map((t) => ({ ...t })) as unknown as Record<string, unknown>[] };
    }

    if (/^SELECT tracker_id, COALESCE\(SUM\(amount_paise\), 0\) AS total_paise/i.test(sql)) {
      const grouped = new Map<number, { total_paise: number; cleared_paise: number; pending_paise: number; entry_count: number; last_date: string | null }>();
      for (const tx of transactions.values()) {
        if (tx.tracker_id === null || tx.is_active !== 1) continue;
        const cur = grouped.get(tx.tracker_id) ?? {
          total_paise: 0,
          cleared_paise: 0,
          pending_paise: 0,
          entry_count: 0,
          last_date: null,
        };
        cur.total_paise += tx.amount_paise;
        cur.pending_paise += tx.amount_paise;
        cur.entry_count += 1;
        if (!cur.last_date || tx.expense_date > cur.last_date) cur.last_date = tx.expense_date;
        grouped.set(tx.tracker_id, cur);
      }
      return {
        rows: [...grouped.entries()].map(([tracker_id, agg]) => ({ tracker_id, ...agg })),
      };
    }

    if (/^SELECT tracker_id, COALESCE\(SUM\(CASE WHEN kind = 'DEPOSIT'/i.test(sql)) {
      return { rows: [] };
    }

    if (/^SELECT pt\.\*,.*FROM personal_trackers pt LEFT JOIN transactions/i.test(sql)) {
      const status = String(bindings[0]) as "ACTIVE" | "ARCHIVED";
      return { rows: trackerOverviewRows(status) as unknown as Record<string, unknown>[] };
    }

    if (/^SELECT COUNT\(\*\) AS cnt FROM personal_trackers WHERE status = 'ARCHIVED'/i.test(sql)) {
      const cnt = [...trackers.values()].filter((t) => t.status === "ARCHIVED").length;
      return { rows: [{ cnt }] };
    }

    if (/^SELECT \* FROM personal_trackers WHERE id = \?/i.test(sql)) {
      const id = Number(bindings[0]);
      const row = trackers.get(id);
      if (!row) return { rows: [] };
      if (sql.includes("status = 'ACTIVE'") && row.status !== "ACTIVE") return { rows: [] };
      return { rows: [{ ...row }] };
    }

    if (/^SELECT \* FROM personal_trackers WHERE \(LOWER\(tag\) = \?/i.test(sql)) {
      const withHash = String(bindings[0]).toLowerCase();
      const normTag = String(bindings[1]).toLowerCase();
      const plain = String(bindings[2]).toLowerCase();
      const row = [...trackers.values()].find(
        (t) =>
          (t.tag.toLowerCase() === withHash ||
            t.tag.toLowerCase() === normTag ||
            t.name.toLowerCase() === plain) &&
          (!sql.includes("status = 'ACTIVE'") || t.status === "ACTIVE")
      );
      return { rows: row ? [{ ...row }] : [] };
    }

    if (/^INSERT INTO personal_trackers/i.test(sql)) {
      const [tag, name, thread_id, target_budget_paise, include_in_monthly] = bindings as [
        string,
        string,
        number | null,
        number,
        number,
      ];
      const created = addTracker({
        tag,
        name,
        thread_id,
        target_budget_paise,
        include_in_monthly,
      });
      return { rows: [{ ...created } as unknown as Record<string, unknown>], changes: 1, last_row_id: created.id };
    }

    if (/^UPDATE personal_trackers SET target_budget_paise = \?/i.test(sql)) {
      const [budget, id] = bindings as [number, number];
      const row = trackers.get(id);
      if (row) row.target_budget_paise = budget;
      return { changes: row ? 1 : 0 };
    }

    if (/^UPDATE personal_trackers SET status = \?/i.test(sql)) {
      const [status, id] = bindings as ["ACTIVE" | "ARCHIVED", number];
      const row = trackers.get(id);
      if (row) row.status = status;
      return { changes: row ? 1 : 0 };
    }

    if (/^UPDATE personal_trackers SET include_in_monthly =/i.test(sql)) {
      const id = Number(bindings[bindings.length - 1]);
      const row = trackers.get(id);
      if (row) {
        row.include_in_monthly = bindings.length === 2 ? Number(bindings[0]) : row.include_in_monthly === 1 ? 0 : 1;
      }
      return { changes: row ? 1 : 0 };
    }

    // Unified CTE history queries (v4.2.0)
    if (/^WITH unified AS \(/i.test(sql)) {
      const trackerId = Number(bindings[0]);
      const txs = [...transactions.values()]
        .filter((tx) => tx.tracker_id === trackerId && tx.is_active === 1)
        .sort((a, b) => (a.expense_date < b.expense_date ? 1 : -1));
      if (sql.includes("AS filtered_count")) {
        const total = txs.reduce((a, b) => a + b.amount_paise, 0);
        return {
          rows: [
            {
              filtered_count: txs.length,
              total_paise: total,
              cleared_paise: 0,
              pending_paise: total,
              deposited_paise: 0,
            },
          ],
        };
      }
      const limit = Number(bindings[2] ?? 6);
      const offset = Number(bindings[3] ?? 0);
      return {
        rows: txs.slice(offset, offset + limit).map((tx) => ({
          id: tx.id,
          entry_date: tx.expense_date,
          category: tx.category,
          description: tx.description,
          amount_paise: tx.amount_paise,
          payment_method: tx.payment_method,
          has_receipt: tx.receipt_file_id ? 1 : 0,
          kind: "EXPENSE",
          ledger_status: "PENDING",
        })),
      };
    }

    // Tracker summary queries (v4.2.0)
    if (/^SELECT COALESCE\(SUM\(amount_paise\), 0\) AS total_paise,.*AS tx_count/i.test(sql)) {
      const trackerId = Number(bindings[0]);
      const txs = [...transactions.values()].filter(
        (tx) => tx.tracker_id === trackerId && tx.is_active === 1
      );
      const dates = txs.map((t) => t.expense_date).sort();
      const total = txs.reduce((a, b) => a + b.amount_paise, 0);
      return {
        rows: [
          {
            total_paise: total,
            cleared_paise: 0,
            cleared_count: 0,
            pending_paise: total,
            pending_count: txs.length,
            tx_count: txs.length,
            first_date: dates[0] ?? null,
            last_date: dates[dates.length - 1] ?? null,
          },
        ],
      };
    }

    if (/^SELECT COALESCE\(SUM\(CASE WHEN kind = 'DEPOSIT'/i.test(sql)) {
      return {
        rows: [
          {
            deposited_paise: 0,
            deposit_count: 0,
            note_count: 0,
            first_date: null,
            last_date: null,
          },
        ],
      };
    }

    if (/^SELECT COALESCE\(SUM\(amount_paise\), 0\) AS month_paise FROM transactions WHERE tracker_id = \?/i.test(sql)) {
      const [trackerId, ym] = bindings as [number, string];
      const txs = [...transactions.values()].filter(
        (tx) =>
          tx.tracker_id === trackerId &&
          tx.is_active === 1 &&
          tx.expense_date.startsWith(ym)
      );
      return { rows: [{ month_paise: txs.reduce((a, b) => a + b.amount_paise, 0) }] };
    }

    if (/^SELECT id, entry_date, category, description, amount_paise/i.test(sql)) {
      const trackerId = Number(bindings[0]);
      const limit = Number(bindings[2] ?? 8);
      const txs = [...transactions.values()]
        .filter((tx) => tx.tracker_id === trackerId && tx.is_active === 1)
        .sort((a, b) => (a.expense_date < b.expense_date ? 1 : -1))
        .slice(0, limit);
      return {
        rows: txs.map((tx) => ({
          id: tx.id,
          entry_date: tx.expense_date,
          category: tx.category,
          description: tx.description,
          amount_paise: tx.amount_paise,
          payment_method: tx.payment_method,
          has_receipt: tx.receipt_file_id ? 1 : 0,
          kind: "EXPENSE",
          ledger_status: "PENDING",
        })),
      };
    }

    // transactions CRUD
    if (/^SELECT t\.\*, e\.tag AS event_tag, pt\.tag AS tracker_tag/i.test(sql)) {
      const txId = String(bindings[0]);
      const tx = transactions.get(txId);
      if (!tx) return { rows: [] };
      const trk = tx.tracker_id ? trackers.get(tx.tracker_id) : null;
      return {
        rows: [
          {
            ...tx,
            event_tag: null,
            tracker_tag: trk?.tag ?? null,
            payer_label: null,
            creator_first_name: "Owner",
          },
        ],
      };
    }

    if (/^INSERT INTO transactions/i.test(sql)) {
      const id = String(bindings[0]);
      addTx({
        id,
        event_id: (bindings[1] as number | null) ?? null,
        tracker_id: (bindings[2] as number | null) ?? null,
        created_by_user_id: Number(bindings[4]),
        payment_source: bindings[5] as "PERSONAL" | "KITTY",
        payment_method: bindings[6] as "UPI" | "CASH" | "CARD",
        amount_paise: Number(bindings[7]),
        category: String(bindings[8]),
        description: String(bindings[9]),
        is_personal: Number(bindings[10]),
        expense_date: String(bindings[12]),
        source_chat_id: bindings[15] ? String(bindings[15]) : null,
        source_thread_id: bindings[16] !== null && bindings[16] !== undefined ? Number(bindings[16]) : null,
      });
      return { changes: 1 };
    }

    if (/^UPDATE transactions SET tracker_id = \? WHERE id = \?/i.test(sql)) {
      const [trackerId, txId] = bindings as [number | null, string];
      const tx = transactions.get(txId);
      if (tx && tx.is_personal === 1 && tx.is_active === 1) {
        tx.tracker_id = trackerId;
        return { changes: 1 };
      }
      return { changes: 0 };
    }

    if (/^UPDATE transactions SET mirror_message_id = \? WHERE id = \?/i.test(sql)) {
      const [mirrorId, txId] = bindings as [number | null, string];
      const tx = transactions.get(txId);
      if (tx) {
        tx.mirror_message_id = mirrorId;
        return { changes: 1 };
      }
      return { changes: 0 };
    }

    if (/^UPDATE transactions SET source_message_id = COALESCE/i.test(sql)) {
      const [sourceMsgId, mirrorMsgId, txId] = bindings as [number | null, number | null, string];
      const tx = transactions.get(txId);
      if (tx) {
        if (sourceMsgId !== null) tx.source_message_id = sourceMsgId;
        if (mirrorMsgId !== null) tx.mirror_message_id = mirrorMsgId;
        return { changes: 1 };
      }
      return { changes: 0 };
    }

    if (/^UPDATE transactions SET is_active = \? WHERE id = \?/i.test(sql)) {
      const [active, txId] = bindings as [number, string];
      const tx = transactions.get(txId);
      if (tx) {
        tx.is_active = active;
        return { changes: 1 };
      }
      return { changes: 0 };
    }

    // tx_drafts CRUD
    if (/^SELECT \* FROM tx_drafts WHERE token = \?/i.test(sql)) {
      const [token, nowSec] = bindings as [string, number];
      const d = drafts.get(token);
      if (d && d.expires_at >= nowSec) return { rows: [{ ...d }] };
      return { rows: [] };
    }

    if (/^UPDATE tx_drafts SET step = \?, amount_paise = \?, purpose = \?, category = \?, tracker_id = \?/i.test(sql)) {
      const hasAlreadyPaid = sql.includes("already_paid = ?");
      const step = bindings[0] as TxDraftRecord["step"];
      const amount_paise = (bindings[1] as number | null) ?? null;
      const purpose = (bindings[2] as string | null) ?? null;
      const category = (bindings[3] as TxDraftRecord["category"]) ?? null;
      const tracker_id = (bindings[4] as number | null) ?? null;
      const payment_source = bindings[5] as TxDraftRecord["payment_source"];
      const payment_method = bindings[6] as TxDraftRecord["payment_method"];
      const already_paid = hasAlreadyPaid ? Number(bindings[7] ?? 0) : 0;
      const offset = hasAlreadyPaid ? 8 : 7;
      const expires_at = Number(bindings[offset]);
      const token = String(bindings[offset + 1]);
      const actorId = Number(bindings[offset + 2]);
      const d = drafts.get(token);
      if (d && d.actor_telegram_id === actorId) {
        d.step = step;
        d.amount_paise = amount_paise;
        d.purpose = purpose;
        d.category = category;
        d.tracker_id = tracker_id;
        d.payment_source = payment_source;
        d.payment_method = payment_method;
        d.already_paid = already_paid;
        d.expires_at = expires_at;
        return { rows: [{ ...d }], changes: 1 };
      }
      return { rows: [], changes: 0 };
    }

    // users table support for UsersRepo.syncUser
    if (/^INSERT INTO users/i.test(sql)) {
      return { rows: [{ ...sampleOwner }], changes: 1 };
    }
    if (/^SELECT \* FROM users WHERE telegram_id = \?/i.test(sql)) {
      return { rows: [{ ...sampleOwner }] };
    }

    if (/^DELETE FROM tx_drafts WHERE token = \? AND actor_telegram_id = \? AND expires_at >= \? RETURNING \*/i.test(sql)) {
      const [token, actorId, nowSec] = bindings as [string, number, number];
      const d = drafts.get(token);
      if (d && d.actor_telegram_id === actorId && d.expires_at >= nowSec) {
        drafts.delete(token);
        return { rows: [{ ...d }], changes: 1 };
      }
      return { rows: [], changes: 0 };
    }

    // pending_actions CRUD
    if (/^INSERT INTO pending_actions/i.test(sql)) {
      const [token, action_type, actor_telegram_id, payload_json, expires_at] = bindings as [
        string,
        string,
        number,
        string,
        number,
      ];
      pendingActions.set(token, { token, action_type, actor_telegram_id, payload_json, expires_at });
      return { changes: 1 };
    }

    const pendingInMatch = /^SELECT .*FROM pending_actions WHERE action_type IN \(([^)]+)\) AND actor_telegram_id = \?/i.exec(sql);
    if (pendingInMatch) {
      const inPart = pendingInMatch[1];
      const placeholderCount = (inPart.match(/\?/g) ?? []).length;
      const types =
        placeholderCount > 0
          ? (bindings.slice(0, placeholderCount) as string[])
          : inPart
              .split(",")
              .map((s) => s.trim().replace(/^'|'$/g, ""));
      const actorId = Number(bindings[placeholderCount]);
      const nowSec = Number(bindings[placeholderCount + 1]);
      const rows = [...pendingActions.values()].filter(
        (a) =>
          a.actor_telegram_id === actorId &&
          types.includes(a.action_type) &&
          a.expires_at >= nowSec
      );
      return { rows: rows.reverse() as unknown as Record<string, unknown>[] };
    }

    if (/^DELETE FROM pending_actions WHERE token = \? AND actor_telegram_id = \? AND expires_at >= \? RETURNING /i.test(sql)) {
      const [token, actorId, nowSec] = bindings as [string, number, number];
      const row = pendingActions.get(token);
      if (row && row.actor_telegram_id === actorId && row.expires_at >= nowSec) {
        pendingActions.delete(token);
        return { rows: [{ ...row }], changes: 1 };
      }
      return { rows: [], changes: 0 };
    }

    if (/^DELETE FROM pending_actions WHERE token = \?/i.test(sql)) {
      const token = String(bindings[0]);
      pendingActions.delete(token);
      return { changes: 1 };
    }

    return { rows: [], changes: 0 };
  }

  function makeStatement(sql: string, bindings: unknown[] = []) {
    return {
      bind(...args: unknown[]) {
        return makeStatement(sql, args);
      },
      async all<T = Record<string, unknown>>() {
        const res = await execSql(sql, bindings);
        return { results: (res.rows ?? []) as T[], success: true, meta: { changes: res.changes ?? 0 } };
      },
      async first<T = Record<string, unknown>>() {
        const res = await execSql(sql, bindings);
        return ((res.rows && res.rows[0]) ?? null) as T | null;
      },
      async run() {
        const res = await execSql(sql, bindings);
        return {
          results: res.rows ?? [],
          success: true,
          meta: { changes: res.changes ?? 0, last_row_id: res.last_row_id ?? 1 },
        };
      },
    };
  }

  const db = {
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(stmts: ReturnType<typeof makeStatement>[]) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  } as unknown as D1Database;

  return { db, trackers, transactions, drafts, pendingActions, addTracker, addTx };
}

function createFakeTelegram() {
  let msgSeq = 900;
  const tg = {
    answerCallbackQuery: vi.fn(async () => ({ ok: true })),
    safeEditMessageText: vi.fn(async () => ({ ok: true, unchanged: false })),
    safeEditReplyMarkup: vi.fn(async () => ({ ok: true })),
    sendMessage: vi.fn(async () => ({ ok: true, result: { message_id: ++msgSeq } })),
    sendTextFile: vi.fn(async () => ({ ok: true, result: { message_id: ++msgSeq } })),
    deleteOrRedact: vi.fn(async () => ({ ok: true })),
    deleteMessage: vi.fn(async () => ({ ok: true })),
    pinChatMessage: vi.fn(async () => ({ ok: true })),
    createForumTopic: vi.fn(async () => ({ ok: true, result: { message_thread_id: 95 } })),
  } as unknown as TelegramClient;
  return tg;
}

const sampleWorkspace: WorkspaceConfig = {
  id: 1,
  supergroup_id: "-100999888777",
  topic_dashboard: 10,
  topic_personal: 20,
  topic_receipts: 30,
  topic_audit_log: 40,
  topic_reminders: 50,
  dashboard_message_id: 101,
  dm_chat_id: "555000",
  dm_dashboard_message_id: 202,
  bot_username: "wayfare_test_bot",
  reminder_cadence_hours: 72,
  iou_reminders_enabled: 1,
  reminders_settings_message_id: null,
};

const sampleOwner: UserRecord = {
  id: 1,
  telegram_id: 555000,
  username: "owner",
  first_name: "Owner",
  reminder_opt_in: 1,
};

function makeAwaitableCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: vi.fn((p: Promise<unknown>) => {
      pending.push(p);
    }),
    passThroughOnException: vi.fn(),
    props: {},
  } as unknown as ExecutionContext;
  return {
    ctx,
    async flush() {
      await Promise.allSettled(pending);
    },
  };
}

function makeCallback(data: string, opts?: { chatId?: number; messageId?: number }): TelegramCallbackQuery {
  return {
    id: "cq-1",
    from: { id: 555000, is_bot: false, first_name: "Owner", username: "owner" },
    data,
    message: {
      message_id: opts?.messageId ?? 777,
      date: Math.floor(Date.now() / 1000),
      chat: { id: opts?.chatId ?? 555000, type: opts?.chatId && opts.chatId < 0 ? "supergroup" : "private" },
      text: "Card",
    },
  };
}

describe("Wayfare v3.14 — Ledger Management Menus & Transaction Routing", () => {
  it("parses absolute, relative (+/-), and clear ledger budget inputs accurately", () => {
    expect(parseLedgerBudgetInput("35000", 1000000)).toEqual({ ok: true, nextBudgetPaise: 3500000 });
    expect(parseLedgerBudgetInput("₹50k", 0)).toEqual({ ok: true, nextBudgetPaise: 5000000 });
    expect(parseLedgerBudgetInput("+5000", 2000000)).toEqual({ ok: true, nextBudgetPaise: 2500000 });
    expect(parseLedgerBudgetInput("-25000", 2000000)).toEqual({ ok: true, nextBudgetPaise: 0 });
    expect(parseLedgerBudgetInput("0", 2000000)).toEqual({ ok: true, nextBudgetPaise: 0 });
    expect(parseLedgerBudgetInput("remove", 2000000)).toEqual({ ok: true, nextBudgetPaise: 0 });
    expect(parseLedgerBudgetInput("not-a-number", 2000000)).toEqual({ ok: false });
  });

  it("routes a saved personal slip to a solo-topic ledger, posts a live copy in its topic, cleans up on re-route/unlink, and removes both copies on Undo", async () => {
    const mock = createLedgerMockD1();
    const doctor = mock.addTracker({ id: 1, tag: "#Doctor", name: "Doctor", thread_id: 90 });
    const home = mock.addTracker({ id: 2, tag: "#Home", name: "Home", thread_id: 91 });
    mock.addTx({
      id: "TX-ROUTE001",
      amount_paise: 120000,
      description: "Consultation",
      source_chat_id: "555000",
      source_message_id: 777,
    });

    const tg = createFakeTelegram();
    const env = { DB: mock.db, OWNER_TELEGRAM_ID: "555000" } as unknown as Env;
    const { ctx, flush } = makeAwaitableCtx();

    // 1. Open ledger picker on saved slip
    await handleTxCallbacks({
      cq: makeCallback(`${CB.TX_TRK_OPEN}TX-ROUTE001`),
      data: `${CB.TX_TRK_OPEN}TX-ROUTE001`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    expect(tg.safeEditReplyMarkup).toHaveBeenCalledTimes(1);

    // 2. Route TX-ROUTE001 -> #Doctor (solo topic 90)
    await handleTxCallbacks({
      cq: makeCallback(`${CB.TX_TRK_SET}TX-ROUTE001:${doctor.id}`),
      data: `${CB.TX_TRK_SET}TX-ROUTE001:${doctor.id}`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    await flush();

    const routedTx = mock.transactions.get("TX-ROUTE001")!;
    expect(routedTx.tracker_id).toBe(doctor.id);
    expect(routedTx.mirror_message_id).toBe(901);
    expect(tg.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        chat_id: sampleWorkspace.supergroup_id,
        message_thread_id: 90,
        text: expect.stringContaining("#Doctor"),
      })
    );
    expect(tg.safeEditMessageText).toHaveBeenCalledWith(
      expect.objectContaining({
        chat_id: 555000,
        message_id: 777,
        text: expect.stringContaining("#Doctor"),
      })
    );

    // 3. Re-route TX-ROUTE001 -> #Home (solo topic 91) removes old copy 901 & posts new copy in topic 91
    await handleTxCallbacks({
      cq: makeCallback(`${CB.TX_TRK_SET}TX-ROUTE001:${home.id}`),
      data: `${CB.TX_TRK_SET}TX-ROUTE001:${home.id}`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    await flush();

    expect(tg.deleteOrRedact).toHaveBeenCalledWith(
      sampleWorkspace.supergroup_id,
      901,
      expect.stringContaining("TX-ROUTE001")
    );
    expect(mock.transactions.get("TX-ROUTE001")!.tracker_id).toBe(home.id);
    const secondMirrorId = mock.transactions.get("TX-ROUTE001")!.mirror_message_id;
    expect(secondMirrorId).toBeTruthy();
    expect(secondMirrorId).not.toBe(901);

    // 4. Undo on DM slip removes BOTH the DM slip and the solo-topic copy
    await handleTxCallbacks({
      cq: makeCallback(`${CB.TX_UNDO}TX-ROUTE001`),
      data: `${CB.TX_UNDO}TX-ROUTE001`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    expect(mock.transactions.get("TX-ROUTE001")!.is_active).toBe(0);
    expect(mock.transactions.get("TX-ROUTE001")!.mirror_message_id).toBeNull();
    expect(tg.deleteOrRedact).toHaveBeenCalledWith(
      sampleWorkspace.supergroup_id,
      secondMirrorId,
      expect.stringContaining("Removed")
    );
  });

  it("lets owner choose a destination ledger during Step 3 of guided entry and mirrors saved slip into its solo topic", async () => {
    const mock = createLedgerMockD1();
    const doctor = mock.addTracker({ id: 1, tag: "#Doctor", name: "Doctor", thread_id: 90 });

    const draft: TxDraftRecord = {
      token: "DFT-LEDGER01",
      chat_id: "555000",
      thread_id: 0,
      actor_telegram_id: 555000,
      scope: "PERSONAL",
      event_id: null,
      tracker_id: null,
      step: "METHOD",
      amount_paise: 85000,
      purpose: "Lab test",
      category: "Health",
      payment_source: "PERSONAL",
      payment_method: "UPI",
      draft_message_id: 777,
      expires_at: Math.floor(Date.now() / 1000) + 1800,
    };
    mock.drafts.set(draft.token, draft);

    const tg = createFakeTelegram();
    const env = { DB: mock.db, OWNER_TELEGRAM_ID: "555000" } as unknown as Env;
    const { ctx, flush } = makeAwaitableCtx();

    // 1. Open Step-3 ledger picker
    await handleDraftCallbacks({
      cq: makeCallback(`${CB.DFT_TRK_OPEN}${draft.token}`),
      data: `${CB.DFT_TRK_OPEN}${draft.token}`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    expect(tg.safeEditReplyMarkup).toHaveBeenCalledTimes(1);

    // 2. Pick #Doctor
    await handleDraftCallbacks({
      cq: makeCallback(`${CB.DFT_TRK_SET}${draft.token}:${doctor.id}`),
      data: `${CB.DFT_TRK_SET}${draft.token}:${doctor.id}`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    expect(mock.drafts.get(draft.token)!.tracker_id).toBe(doctor.id);
    expect(tg.safeEditMessageText).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining("Ledger: <b>#Doctor</b>"),
      })
    );

    // 3. Save with UPI -> commits into #Doctor and posts slip copy to topic 90
    await handleDraftCallbacks({
      cq: makeCallback(`${CB.DFT_SAVE}${draft.token}:PU`),
      data: `${CB.DFT_SAVE}${draft.token}:PU`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    await flush();

    const saved = [...mock.transactions.values()][0];
    expect(saved.tracker_id).toBe(doctor.id);
    expect(saved.amount_paise).toBe(85000);
    expect(saved.mirror_message_id).toBe(901);
    expect(tg.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        chat_id: sampleWorkspace.supergroup_id,
        message_thread_id: 90,
        text: expect.stringContaining("Lab test"),
      })
    );
  });

  it("handles full button-driven /ledger lifecycle: Create prompt, Budget preset + custom reply, History pagination, Archive confirm & Restore", async () => {
    const mock = createLedgerMockD1();
    const tg = createFakeTelegram();
    const env = { DB: mock.db, OWNER_TELEGRAM_ID: "555000" } as unknown as Env;
    const { ctx, flush } = makeAwaitableCtx();

    // 1. Tap "+ New Ledger" -> stages LEDGER_CREATE_PROMPT
    await handleTrackerCallbacks({
      cq: makeCallback(CB.TRK_NEW),
      data: CB.TRK_NEW,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    expect(mock.pendingActions.size).toBe(1);

    // 2. Owner replies "Car Maintenance 50k" -> creates #CarMaintenance with ₹50,000 budget
    const createReply: TelegramMessage = {
      message_id: 50,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 555000, type: "private" },
      from: { id: 555000, is_bot: false, first_name: "Owner", username: "owner" },
      text: "Car Maintenance 50k",
    };
    const actionsRepo = new ActionsRepo(mock.db);
    const createPrompt = await actionsRepo.findActiveLedgerPromptForSlot("555000", undefined, 555000);
    expect(createPrompt).not.toBeNull();
    const handledCreate = await handleLedgerPromptTextReply({
      msg: createReply,
      prompt: createPrompt!,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
    });
    expect(handledCreate.status).toBe(200);
    expect(mock.trackers.size).toBe(1);
    const created = [...mock.trackers.values()][0];
    expect(created.tag).toBe("#CarMaintenance");
    expect(created.target_budget_paise).toBe(5000000);

    // 3. Budget preset (₹25k = 2500000 paise) + custom prompt ("+10k" -> ₹35k)
    await handleTrackerCallbacks({
      cq: makeCallback(`${CB.TRK_BUDGET_SET}${created.id}:2500000`),
      data: `${CB.TRK_BUDGET_SET}${created.id}:2500000`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    expect(mock.trackers.get(created.id)!.target_budget_paise).toBe(2500000);

    await handleTrackerCallbacks({
      cq: makeCallback(`${CB.TRK_BUDGET_CUSTOM}${created.id}`),
      data: `${CB.TRK_BUDGET_CUSTOM}${created.id}`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    const budgetReply: TelegramMessage = {
      ...createReply,
      message_id: 51,
      text: "+10k",
    };
    const budgetPrompt = await actionsRepo.findActiveLedgerPromptForSlot("555000", undefined, 555000);
    expect(budgetPrompt).not.toBeNull();
    const handledBudget = await handleLedgerPromptTextReply({
      msg: budgetReply,
      prompt: budgetPrompt!,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
    });
    expect(handledBudget.status).toBe(200);
    expect(mock.trackers.get(created.id)!.target_budget_paise).toBe(3500000);

    // 4. Paginated history (10 entries -> page 1 of 2 & page 2 of 2)
    for (let i = 1; i <= 10; i++) {
      mock.addTx({
        id: `TX-CAR000${String(i).padStart(2, "0")}`,
        tracker_id: created.id,
        amount_paise: 10000 * i,
        description: `Service #${i}`,
        expense_date: `2026-12-${String(i).padStart(2, "0")}`,
      });
    }
    await handleTrackerCallbacks({
      cq: makeCallback(`${CB.TRK_HIST}${created.id}:2`),
      data: `${CB.TRK_HIST}${created.id}:2`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    expect(tg.safeEditMessageText).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: expect.stringContaining("Page 2 of 2"),
      })
    );

    // 5. Safe Archive confirmation -> Archive -> Archived list -> Restore
    await handleTrackerCallbacks({
      cq: makeCallback(`${CB.TRK_ARCH_CONFIRM}${created.id}`),
      data: `${CB.TRK_ARCH_CONFIRM}${created.id}`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    expect(mock.trackers.get(created.id)!.status).toBe("ACTIVE");
    expect(tg.safeEditMessageText).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: expect.stringContaining("Archive Ledger?"),
      })
    );

    await handleTrackerCallbacks({
      cq: makeCallback(`${CB.TRK_ARCHIVE}${created.id}`),
      data: `${CB.TRK_ARCHIVE}${created.id}`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    await flush();
    expect(mock.trackers.get(created.id)!.status).toBe("ARCHIVED");

    await handleTrackerCallbacks({
      cq: makeCallback(CB.TRK_ARCH_LIST),
      data: CB.TRK_ARCH_LIST,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    expect(tg.safeEditMessageText).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: expect.stringContaining("🗄️ Archived Ledgers"),
      })
    );

    await handleTrackerCallbacks({
      cq: makeCallback(`${CB.TRK_RESTORE}${created.id}`),
      data: `${CB.TRK_RESTORE}${created.id}`,
      env,
      tg,
      ctx,
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    await flush();
    expect(mock.trackers.get(created.id)!.status).toBe("ACTIVE");
  });
});
