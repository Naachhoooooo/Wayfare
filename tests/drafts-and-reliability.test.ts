import { describe, expect, it, vi } from "vitest";
import { CB, DRAFT_TTL_SECONDS } from "../src/config/constants";
import { DraftsRepo } from "../src/db/drafts";
import { IousRepo } from "../src/db/ious";
import { LedgerRepo } from "../src/db/ledger";
import { ensureColumns, isDuplicateColumnError } from "../src/db/schema";
import { TrackersRepo } from "../src/db/trackers";
import { handleCallbackQuery } from "../src/handlers/callbacks";
import { handleIouCallbacks } from "../src/handlers/callbacks/ious";
import { handleSettingsAndDashboardCallbacks } from "../src/handlers/callbacks/settings";
import { handleTrackerCommands } from "../src/handlers/commands/trackers";
import { handleDraftCallbacks } from "../src/handlers/drafts";
import { TelegramClient } from "../src/services/telegram";
import { TxDraftRecord, UserRecord, WorkspaceConfig } from "../src/types/domain";
import { Env } from "../src/types/env";
import { TelegramCallbackQuery, TelegramMessage } from "../src/types/telegram";

// Lightweight D1 test harness that models Cloudflare D1's real constraints:
// - Rejects `ALTER TABLE ... ADD COLUMN ... REFERENCES ...` (matching live D1 with foreign_keys = ON)
// - Tracks table columns via PRAGMA table_info (quoted or unquoted)
// - Validates required INSERT columns against current tableColumns
// - Supports tx_drafts, transactions, users, personal_trackers, personal_ious, and workspaces
interface MockD1Options {
  initialColumns?: Record<string, string[]>;
  failNextInsertTx?: boolean;
  failNextAlterError?: string | null;
  failPragma?: boolean;
}

function createMockD1(options: MockD1Options = {}) {
  const tableColumns = new Map<string, string[]>(
    Object.entries(
      options.initialColumns ?? {
        transactions: [
          "id",
          "event_id",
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
          "source_chat_id",
          "source_thread_id",
          "is_active",
        ],
        tx_drafts: [
          "token",
          "chat_id",
          "thread_id",
          "actor_telegram_id",
          "scope",
          "event_id",
          "step",
          "amount_paise",
          "purpose",
          "category",
          "payment_source",
          "payment_method",
          "draft_message_id",
          "expires_at",
        ],
        personal_ious: [
          "id",
          "person_key",
          "person_label",
          "amount_paise",
          "paid_paise",
          "payment_method",
          "note",
          "lent_date",
          "status",
          "settled_at",
          "created_at",
        ],
      }
    )
  );

  const drafts = new Map<string, TxDraftRecord>();
  const transactions = new Map<string, Record<string, unknown>>();
  const ious = new Map<string, Record<string, unknown>>();
  const executedSql: string[] = [];
  let failNextInsertTx = options.failNextInsertTx ?? false;
  let failNextAlterError = options.failNextAlterError ?? null;

  function makeStatement(sql: string, bindings: unknown[] = []) {
    const stmt = {
      _sql: sql,
      _bindings: bindings,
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
        return { results: res.rows ?? [], success: true, meta: { changes: res.changes ?? 0, last_row_id: 1 } };
      },
    };
    return stmt;
  }

  async function execSql(
    rawSql: string,
    bindings: unknown[]
  ): Promise<{ rows?: Record<string, unknown>[]; changes?: number }> {
    const sql = rawSql.trim().replace(/\s+/g, " ");
    executedSql.push(sql);

    // PRAGMA table_info("<table>" | <table>)
    const pragmaMatch = /^PRAGMA table_info\("?([a-zA-Z0-9_]+)"?\)$/i.exec(sql);
    if (pragmaMatch) {
      if (options.failPragma) {
        throw new Error("D1_ERROR: PRAGMA table_info not permitted in this context");
      }
      const cols = tableColumns.get(pragmaMatch[1]) ?? [];
      return { rows: cols.map((name) => ({ name })) };
    }

    // ALTER TABLE "<table>" ADD COLUMN "<col>" <def> (quoted or unquoted)
    const alterMatch = /^ALTER TABLE "?([a-zA-Z0-9_]+)"? ADD COLUMN "?([a-zA-Z0-9_]+)"? (.+)$/i.exec(sql);
    if (alterMatch) {
      const [, table, col, def] = alterMatch;
      if (failNextAlterError) {
        const msg = failNextAlterError;
        failNextAlterError = null;
        throw new Error(msg);
      }
      if (/\bREFERENCES\b/i.test(def)) {
        throw new Error("D1_ERROR: Cannot add a REFERENCES column via runtime ALTER TABLE");
      }
      const cols = tableColumns.get(table) ?? [];
      if (cols.includes(col)) {
        throw new Error(`D1_ERROR: duplicate column name: ${col}`);
      }
      cols.push(col);
      tableColumns.set(table, cols);
      return { changes: 0 };
    }

    if (/^CREATE (?:TABLE|INDEX|UNIQUE INDEX)/i.test(sql)) {
      return { changes: 0 };
    }

    // tx_drafts operations
    if (/^SELECT \* FROM tx_drafts WHERE token = \?/i.test(sql)) {
      const [token, nowSec] = bindings as [string, number];
      const d = drafts.get(token);
      if (d && d.expires_at >= nowSec) return { rows: [{ ...d }] };
      return { rows: [] };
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

    if (/^DELETE FROM tx_drafts WHERE chat_id = \? AND thread_id = \? AND actor_telegram_id = \?/i.test(sql)) {
      const [chatId, threadId, actorId] = bindings as [string, number, number];
      let changes = 0;
      for (const [k, v] of drafts.entries()) {
        if (v.chat_id === chatId && v.thread_id === threadId && v.actor_telegram_id === actorId) {
          drafts.delete(k);
          changes += 1;
        }
      }
      return { changes };
    }

    if (/^INSERT INTO tx_drafts/i.test(sql)) {
      const cols = tableColumns.get("tx_drafts") ?? [];
      if (sql.includes("tracker_id") && !cols.includes("tracker_id")) {
        throw new Error("D1_ERROR: table tx_drafts has no column named tracker_id");
      }
      const hasAlreadyPaid = sql.includes("already_paid");
      const hasNullDraftMsg = /NULL, \?\)/i.test(sql);
      const token = String(bindings[0]);
      const chat_id = String(bindings[1]);
      const thread_id = Number(bindings[2]);
      const actor_telegram_id = Number(bindings[3]);
      const scope = bindings[4] as "PERSONAL" | "EVENT";
      const event_id = (bindings[5] as number | null) ?? null;
      const tracker_id = (bindings[6] as number | null) ?? null;
      const step = bindings[7] as "AMOUNT" | "PURPOSE" | "METHOD";
      const amount_paise = (bindings[8] as number | null) ?? null;
      const purpose = (bindings[9] as string | null) ?? null;
      const category = (bindings[10] as TxDraftRecord["category"]) ?? null;
      const payment_source = bindings[11] as "PERSONAL" | "KITTY";
      const payment_method = bindings[12] as "UPI" | "CASH" | "CARD";
      const already_paid = hasAlreadyPaid ? Number(bindings[13] ?? 0) : 0;
      const offset = hasAlreadyPaid ? 14 : 13;
      const draft_message_id = hasNullDraftMsg ? null : ((bindings[offset] as number | null) ?? null);
      const expires_at = Number(hasNullDraftMsg ? bindings[offset] : bindings[offset + 1]);
      const row: TxDraftRecord = {
        token,
        chat_id,
        thread_id,
        actor_telegram_id,
        scope,
        event_id,
        tracker_id,
        step,
        amount_paise,
        purpose,
        category,
        payment_source,
        payment_method,
        already_paid,
        draft_message_id,
        expires_at,
      };
      drafts.set(token, row);
      return { rows: [row as unknown as Record<string, unknown>], changes: 1 };
    }

    // transactions insert / update
    if (/^INSERT INTO transactions/i.test(sql)) {
      const cols = tableColumns.get("transactions") ?? [];
      for (const reqCol of ["tracker_id", "split_mode", "approval_status", "parent_tx_id", "source_chat_id", "source_thread_id"]) {
        if (sql.includes(reqCol) && !cols.includes(reqCol)) {
          throw new Error(`D1_ERROR: table transactions has no column named ${reqCol}`);
        }
      }
      if (failNextInsertTx) {
        failNextInsertTx = false;
        throw new Error("D1_ERROR: transient database timeout");
      }
      const id = String(bindings[0]);
      transactions.set(id, {
        id,
        event_id: bindings[1],
        tracker_id: bindings[2],
        payment_source: bindings[5],
        payment_method: bindings[6],
        amount_paise: bindings[7],
        category: bindings[8],
        description: bindings[9],
        is_personal: bindings[10],
      });
      return { changes: 1 };
    }

    if (/^UPDATE transactions SET payment_method = CASE/i.test(sql)) {
      const txId = String(bindings[0]);
      const tx = transactions.get(txId);
      if (!tx || tx.is_personal !== 1) return { rows: [], changes: 0 };
      const cur = tx.payment_method;
      const next = cur === "UPI" ? "CASH" : cur === "CASH" ? "CARD" : "UPI";
      tx.payment_method = next;
      return { rows: [{ payment_method: next }], changes: 1 };
    }

    // personal_ious
    if (/^INSERT INTO personal_ious/i.test(sql)) {
      const [id, person_key, person_label, amount_paise, payment_method, note, lent_date] = bindings as [
        string,
        string,
        string,
        number,
        string,
        string,
        string,
      ];
      ious.set(id, {
        id,
        person_key,
        person_label,
        amount_paise,
        paid_paise: 0,
        payment_method,
        note,
        lent_date,
        status: "OPEN",
        settled_at: null,
        created_at: new Date().toISOString(),
      });
      return { changes: 1 };
    }

    if (/^SELECT id, person_key, person_label.*FROM personal_ious WHERE status = 'OPEN'/i.test(sql)) {
      const key = String(bindings[0] ?? "");
      const rows = [...ious.values()].filter(
        (r) =>
          r.status === "OPEN" &&
          (!key || r.person_key === key || String(r.person_key).startsWith(key))
      );
      return { rows };
    }

    if (/^SELECT id, person_key, person_label.*FROM personal_ious WHERE id = \?/i.test(sql)) {
      const id = String(bindings[0]);
      const row = ious.get(id);
      return { rows: row ? [{ ...row }] : [] };
    }

    if (/^UPDATE personal_ious SET paid_paise = \?, status = \?/i.test(sql)) {
      const [newPaid, status, , id] = bindings as [number, string, number, string];
      const row = ious.get(id);
      if (row && row.status === "OPEN") {
        row.paid_paise = newPaid;
        row.status = status;
        return { changes: 1 };
      }
      return { changes: 0 };
    }

    if (/^UPDATE personal_ious SET status = 'VOID' WHERE id = \?/i.test(sql)) {
      const id = String(bindings[0]);
      const row = ious.get(id);
      if (row && row.status === "OPEN") {
        row.status = "VOID";
        return { changes: 1 };
      }
      return { changes: 0 };
    }

    return { rows: [], changes: 0 };
  }

  const db = {
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(stmts: ReturnType<typeof makeStatement>[]) {
      const out = [];
      for (const s of stmts) {
        out.push(await s.run());
      }
      return out;
    },
  } as unknown as D1Database;

  return { db, drafts, transactions, ious, executedSql, tableColumns };
}

function createFakeTelegram() {
  const calls: { method: string; args: unknown[] }[] = [];
  const tg = {
    answerCallbackQuery: vi.fn(async (...args: unknown[]) => {
      calls.push({ method: "answerCallbackQuery", args });
      return { ok: true };
    }),
    safeEditMessageText: vi.fn(async (...args: unknown[]) => {
      calls.push({ method: "safeEditMessageText", args });
      return { ok: true, unchanged: false };
    }),
    safeEditReplyMarkup: vi.fn(async (...args: unknown[]) => {
      calls.push({ method: "safeEditReplyMarkup", args });
      return { ok: true };
    }),
    sendMessage: vi.fn(async (...args: unknown[]) => {
      calls.push({ method: "sendMessage", args });
      return { ok: true, result: { message_id: 999 } };
    }),
    sendTextFile: vi.fn(async (...args: unknown[]) => {
      calls.push({ method: "sendTextFile", args });
      return { ok: true, result: { message_id: 1000 } };
    }),
    deleteOrRedact: vi.fn(async (...args: unknown[]) => {
      calls.push({ method: "deleteOrRedact", args });
      return { ok: true };
    }),
    deleteMessage: vi.fn(async (...args: unknown[]) => {
      calls.push({ method: "deleteMessage", args });
      return { ok: true };
    }),
  } as unknown as TelegramClient;
  return { tg, calls };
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

function makeCtx(): ExecutionContext {
  return {
    waitUntil: vi.fn(),
    passThroughOnException: vi.fn(),
    props: {},
  } as unknown as ExecutionContext;
}

function makeCallback(data: string, chatType: "private" | "supergroup" = "private"): TelegramCallbackQuery {
  return {
    id: "cq-123",
    from: { id: 555000, is_bot: false, first_name: "Owner", username: "owner" },
    data,
    message: {
      message_id: 777,
      date: Math.floor(Date.now() / 1000),
      chat: { id: chatType === "private" ? 555000 : -100999888777, type: chatType },
      text: "Draft card",
    },
  };
}

describe("Wayfare v3.12.1 — Self-Healing D1 Schema, Draft Recovery & Reliability", () => {
  it("keeps guided draft TTL at 30 minutes (1800s)", () => {
    expect(DRAFT_TTL_SECONDS).toBe(1800);
  });

  it("upgrades pre-v3.12 transactions table on live D1 without inline REFERENCES and without poisoning WeakSet on errors", async () => {
    // 1. Transient error on first attempt must rethrow and NOT poison cache
    const failingMock = createMockD1({ failNextAlterError: "D1_ERROR: transient lock" });
    const repo1 = new TrackersRepo(failingMock.db);
    await expect(repo1.ensureSchema()).rejects.toThrow("transient lock");
    expect(failingMock.tableColumns.get("transactions")).not.toContain("tracker_id");

    // 2. Next attempt on the exact same DB succeeds and adds tracker_id cleanly (no inline REFERENCES)
    await repo1.ensureSchema();
    expect(failingMock.tableColumns.get("transactions")).toContain("tracker_id");
    const alterSqls = failingMock.executedSql.filter((s) => /^ALTER TABLE "?transactions"?/i.test(s));
    expect(alterSqls.every((s) => !/\bREFERENCES\b/i.test(s))).toBe(true);

    // 3. Genuine duplicate column race is ignored cleanly
    expect(isDuplicateColumnError(new Error("D1_ERROR: duplicate column name: tracker_id"))).toBe(true);
    const raceMock = createMockD1({ failNextAlterError: "D1_ERROR: duplicate column name: tracker_id" });
    await expect(
      ensureColumns(raceMock.db, "transactions", [{ name: "tracker_id", definition: "INTEGER" }])
    ).resolves.toBeUndefined();
  });

  it("saves guided transaction via [ UPI ] button on a pre-v3.12 upgraded DB without Draft expired error", async () => {
    const mock = createMockD1();
    const { tg } = createFakeTelegram();
    const env = { DB: mock.db, OWNER_TELEGRAM_ID: "555000" } as unknown as Env;

    const draft: TxDraftRecord = {
      token: "DFT-UPI12345",
      chat_id: "555000",
      thread_id: 0,
      actor_telegram_id: 555000,
      scope: "PERSONAL",
      event_id: null,
      tracker_id: null,
      step: "METHOD",
      amount_paise: 45000,
      purpose: "Shawarma",
      category: "Food",
      payment_source: "PERSONAL",
      payment_method: "UPI",
      draft_message_id: 777,
      expires_at: Math.floor(Date.now() / 1000) + 1800,
    };
    mock.drafts.set(draft.token, draft);

    const handled = await handleDraftCallbacks({
      cq: makeCallback(`${CB.DFT_SAVE}${draft.token}:PU`),
      data: `${CB.DFT_SAVE}${draft.token}:PU`,
      env,
      tg,
      ctx: makeCtx(),
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });

    expect(handled).toBe(true);
    expect(mock.transactions.size).toBe(1);
    const savedTx = [...mock.transactions.values()][0];
    expect(savedTx.amount_paise).toBe(45000);
    expect(savedTx.payment_method).toBe("UPI");
    expect(mock.drafts.size).toBe(0);
    expect(tg.answerCallbackQuery).toHaveBeenCalledWith("cq-123", "Saved ₹450.00", false);
  });

  it("auto-restores the draft if D1 commit fails on Tap #1 so Tap #2 of [ UPI ] succeeds instead of saying Draft expired", async () => {
    const mock = createMockD1({ failNextInsertTx: true });
    const { tg } = createFakeTelegram();
    const env = { DB: mock.db, OWNER_TELEGRAM_ID: "555000" } as unknown as Env;

    const draft: TxDraftRecord = {
      token: "DFT-RETRY123",
      chat_id: "555000",
      thread_id: 0,
      actor_telegram_id: 555000,
      scope: "PERSONAL",
      event_id: null,
      tracker_id: null,
      step: "METHOD",
      amount_paise: 20000,
      purpose: "Coffee",
      category: "Food",
      payment_source: "PERSONAL",
      payment_method: "UPI",
      draft_message_id: 777,
      expires_at: Math.floor(Date.now() / 1000) + 1800,
    };
    mock.drafts.set(draft.token, draft);

    // Tap #1 hits transient DB error -> restores draft + alerts user cleanly
    await handleDraftCallbacks({
      cq: makeCallback(`${CB.DFT_SAVE}${draft.token}:PU`),
      data: `${CB.DFT_SAVE}${draft.token}:PU`,
      env,
      tg,
      ctx: makeCtx(),
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });

    expect(mock.transactions.size).toBe(0);
    expect(mock.drafts.has(draft.token)).toBe(true);
    expect(tg.answerCallbackQuery).toHaveBeenLastCalledWith(
      "cq-123",
      expect.stringContaining("Could not save right now — please tap again."),
      true
    );
    expect(tg.answerCallbackQuery).toHaveBeenLastCalledWith(
      "cq-123",
      expect.stringContaining("transient database timeout"),
      true
    );

    // Tap #2 succeeds immediately with the restored draft!
    await handleDraftCallbacks({
      cq: makeCallback(`${CB.DFT_SAVE}${draft.token}:PU`),
      data: `${CB.DFT_SAVE}${draft.token}:PU`,
      env,
      tg,
      ctx: makeCtx(),
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });

    expect(mock.transactions.size).toBe(1);
    expect(mock.drafts.size).toBe(0);
    expect(tg.answerCallbackQuery).toHaveBeenLastCalledWith("cq-123", "Saved ₹200.00", false);
  });

  it("answers Telegram with a clear error alert inside global handleCallbackQuery error boundary", async () => {
    const brokenDb = {
      prepare() {
        throw new Error("Simulated D1 crash");
      },
    } as unknown as D1Database;
    const { tg } = createFakeTelegram();
    const env = { DB: brokenDb, OWNER_TELEGRAM_ID: "555000" } as unknown as Env;

    const res = await handleCallbackQuery(
      makeCallback(CB.DASH_REF),
      env,
      tg,
      makeCtx(),
      sampleWorkspace,
      null
    );

    expect(res.status).toBe(200);
    expect(tg.answerCallbackQuery).toHaveBeenCalledWith(
      "cq-123",
      "Something went wrong — please try again.",
      true
    );
  });

  it("strips Supergroup message_thread_id for This Month Log and Export CSV when tapped in Private DM", async () => {
    const mock = createMockD1();
    const { tg } = createFakeTelegram();
    const env = { DB: mock.db, OWNER_TELEGRAM_ID: "555000" } as unknown as Env;

    const pinnedDashCq = makeCallback(CB.DASH_MONTH, "private");
    pinnedDashCq.message!.message_id = sampleWorkspace.dm_dashboard_message_id!;

    await handleSettingsAndDashboardCallbacks({
      cq: pinnedDashCq,
      data: CB.DASH_MONTH,
      env,
      tg,
      ctx: makeCtx(),
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
    });

    expect(tg.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        chat_id: 555000,
        message_thread_id: undefined,
      })
    );

    await handleSettingsAndDashboardCallbacks({
      cq: makeCallback(CB.DASH_CSV, "private"),
      data: CB.DASH_CSV,
      env,
      tg,
      ctx: makeCtx(),
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
    });

    expect(tg.sendTextFile).toHaveBeenCalledWith(
      expect.objectContaining({
        chat_id: 555000,
        message_thread_id: undefined,
      })
    );
  });

  it("cycles personal receipt payment method 3-way: UPI -> CASH -> CARD -> UPI", async () => {
    const mock = createMockD1();
    const ledger = new LedgerRepo(mock.db);
    const { txId } = await ledger.recordExpenseAtomic({
      eventId: null,
      paidByParticipantId: null,
      createdByUserId: 1,
      paymentSource: "PERSONAL",
      paymentMethod: "UPI",
      amountPaise: 10000,
      category: "Food",
      description: "Tea",
      isPersonal: true,
      expenseDate: "2026-12-13",
      splitParticipantIds: [],
      sourceChatId: "555000",
    });

    expect(await ledger.togglePersonalPaymentMethod(txId)).toBe("CASH");
    expect(await ledger.togglePersonalPaymentMethod(txId)).toBe("CARD");
    expect(await ledger.togglePersonalPaymentMethod(txId)).toBe("UPI");
  });

  it("tracks settledIds separately on partial IOU repayment and uses deleteOrRedact on IOU undo", async () => {
    const mock = createMockD1();
    const iousRepo = new IousRepo(mock.db);
    const first = await iousRepo.create({
      personLabel: "Jo",
      amountPaise: 100000,
      paymentMethod: "UPI",
      note: "Dinner",
      lentDate: "2026-12-13",
    });
    const second = await iousRepo.create({
      personLabel: "Jo",
      amountPaise: 100000,
      paymentMethod: "UPI",
      note: "Cab",
      lentDate: "2026-12-13",
    });

    // Partial repayment of ₹1,500 settles `first` completely and only partially reduces `second`
    const repaid = await iousRepo.applyRepaymentByPerson("Jo", 150000);
    expect(repaid).not.toBeNull();
    expect(repaid!.updatedIds).toEqual([first.id, second.id]);
    expect(repaid!.settledIds).toEqual([first.id]);
    expect(repaid!.remainingForPersonPaise).toBe(50000);

    // Undo on `second` uses deleteOrRedact (safe for >48h cards) rather than raw deleteMessage
    const { tg } = createFakeTelegram();
    const env = { DB: mock.db, OWNER_TELEGRAM_ID: "555000" } as unknown as Env;
    await handleIouCallbacks({
      cq: makeCallback(`${CB.IOU_UNDO}${second.id}`),
      data: `${CB.IOU_UNDO}${second.id}`,
      env,
      tg,
      ctx: makeCtx(),
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });
    expect(tg.deleteOrRedact).toHaveBeenCalledTimes(1);
    expect(tg.deleteMessage).not.toHaveBeenCalled();
  });

  it("restores draft row cleanly via DraftsRepo.restoreDraft preserving token and message ID", async () => {
    const mock = createMockD1();
    const repo = new DraftsRepo(mock.db);
    const original: TxDraftRecord = {
      token: "DFT-KEEPME11",
      chat_id: "555000",
      thread_id: 0,
      actor_telegram_id: 555000,
      scope: "PERSONAL",
      event_id: null,
      tracker_id: null,
      step: "METHOD",
      amount_paise: 35000,
      purpose: "Petrol",
      category: "Travel",
      payment_source: "PERSONAL",
      payment_method: "UPI",
      draft_message_id: 888,
      expires_at: Math.floor(Date.now() / 1000) + 60,
    };

    await repo.restoreDraft(original);
    const fetched = await repo.getByToken(original.token);
    expect(fetched).not.toBeNull();
    expect(fetched!.token).toBe("DFT-KEEPME11");
    expect(fetched!.amount_paise).toBe(35000);
    expect(fetched!.draft_message_id).toBe(888);
  });

  it("self-heals pre-v3.2 transactions missing both split_mode and tracker_id when tapping [ UPI ]", async () => {
    const legacyMock = createMockD1({
      initialColumns: {
        transactions: [
          "id",
          "event_id",
          "paid_by_participant_id",
          "created_by_user_id",
          "payment_source",
          "payment_method",
          "amount_paise",
          "category",
          "description",
          "is_personal",
          "expense_date",
          "is_active",
        ],
        tx_drafts: [
          "token",
          "chat_id",
          "thread_id",
          "actor_telegram_id",
          "scope",
          "event_id",
          "step",
          "amount_paise",
          "purpose",
          "category",
          "payment_source",
          "payment_method",
          "draft_message_id",
          "expires_at",
        ],
      },
    });
    const { tg } = createFakeTelegram();
    const env = { DB: legacyMock.db, OWNER_TELEGRAM_ID: "555000" } as unknown as Env;

    const draft: TxDraftRecord = {
      token: "DFT-LEGACY01",
      chat_id: "555000",
      thread_id: 0,
      actor_telegram_id: 555000,
      scope: "PERSONAL",
      event_id: null,
      tracker_id: null,
      step: "METHOD",
      amount_paise: 5600,
      purpose: "Groceries",
      category: "Groceries",
      payment_source: "PERSONAL",
      payment_method: "UPI",
      draft_message_id: 777,
      expires_at: Math.floor(Date.now() / 1000) + 1800,
    };
    legacyMock.drafts.set(draft.token, draft);

    await handleDraftCallbacks({
      cq: makeCallback(`${CB.DFT_SAVE}${draft.token}:PU`),
      data: `${CB.DFT_SAVE}${draft.token}:PU`,
      env,
      tg,
      ctx: makeCtx(),
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      ownerActor: true,
      activeMirror: null,
    });

    expect(legacyMock.transactions.size).toBe(1);
    expect(legacyMock.tableColumns.get("transactions")).toContain("split_mode");
    expect(legacyMock.tableColumns.get("transactions")).toContain("tracker_id");
    expect(tg.answerCallbackQuery).toHaveBeenCalledWith("cq-123", "Saved ₹56.00", false);
  });

  it("falls back to direct ALTER TABLE when PRAGMA table_info fails on D1", async () => {
    const pragmaFailMock = createMockD1({ failPragma: true });
    await expect(
      ensureColumns(pragmaFailMock.db, "transactions", [
        { name: "split_mode", definition: "TEXT NOT NULL DEFAULT 'FULL'" },
        { name: "tracker_id", definition: "INTEGER" },
      ])
    ).resolves.toBeUndefined();
    expect(pragmaFailMock.tableColumns.get("transactions")).toContain("tracker_id");
  });

  it("routes /ledger to Long-Term Ledgers and rejects legacy /track completely", async () => {
    const mock = createMockD1();
    const { tg } = createFakeTelegram();
    const env = { DB: mock.db, OWNER_TELEGRAM_ID: "555000" } as unknown as Env;
    const repos = {
      trackers: new TrackersRepo(mock.db),
      ledger: new LedgerRepo(mock.db),
    } as unknown as import("../src/handlers/commands/context").CommandRepos;

    const makeMsg = (text: string): TelegramMessage => ({
      message_id: 10,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 555000, type: "private" },
      from: { id: 555000, is_bot: false, first_name: "Owner", username: "owner" },
      text,
    });

    const oldTrack = await handleTrackerCommands({
      cmd: "/track",
      args: [],
      msg: makeMsg("/track"),
      env,
      tg,
      ctx: makeCtx(),
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      repos,
    });
    expect(oldTrack).toBeNull();

    const newLedger = await handleTrackerCommands({
      cmd: "/ledger",
      args: [],
      msg: makeMsg("/ledger"),
      env,
      tg,
      ctx: makeCtx(),
      ws: sampleWorkspace,
      actor: sampleOwner,
      actorLabel: "@owner",
      repos,
    });
    expect(newLedger).not.toBeNull();
    const payload = (await newLedger!.json()) as { method: string; text: string };
    expect(payload.method).toBe("sendMessage");
    expect(payload.text).toContain("📒 Ledger Management");
  });

  it("removes Telegram setMyCommands API sync completely from TelegramClient", () => {
    expect("setMyCommands" in TelegramClient.prototype).toBe(false);
  });
});
