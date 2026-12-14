import { describe, expect, it, vi } from "vitest";
import { BalanceRepo } from "../src/db/balance";
import { IousRepo } from "../src/db/ious";
import { LedgerRepo } from "../src/db/ledger";
import { buildPersonalCsv, buildTrackerCsv } from "../src/domain/csv";
import { parseExplicitDateFromText, parseLedgerMultiline } from "../src/domain/ledger-parser";
import { parseManualReminderText } from "../src/domain/money";
import { PersonalTrackerRecord, TrackerEntryRecord, TrackerSummary } from "../src/types/domain";
import { InlineKeyboardMarkup } from "../src/types/telegram";
import {
  renderLedgerEntryPromptCard,
  renderLedgerImportPreviewCard,
  renderMonthlyDashboardCard,
  renderPoolStatusCard,
  renderSettlementOverviewCard,
  renderStartCard,
  renderTrackerDashboardCard,
  renderTrackerEntryDetailCard,
  renderTrackerHistoryCard,
  renderTrackersOverviewCard,
} from "../src/ui/cards";
import { formatTelegramUpdatedTime } from "../src/ui/html";
import {
  ledgerImportConfirmKeyboard,
  trackerDashboardKeyboard,
  trackerEntryDetailKeyboard,
  trackerHistoryKeyboard,
  trackersOverviewKeyboard,
} from "../src/ui/keyboards";

const EMOJI_PATTERN = /\p{Extended_Pictographic}|\p{Emoji_Presentation}/u;

const AJAY_ADVOCATE_NOTE = `Ajay Advocate Expense
Clear 25,000 Clerk Fee
Clear 4,500 Clerk Fee
Clear 10,000 Complaint Fee

16 Sept 2025 Kochi Train

4,500 Clerk Fee on 19 Oct 2025
25,000 Advocate Fee on 23 Oct 2026
2,500 Fee on 28 Oct 2026

50,000 Deposited by Mom on 11 Nov 2026

5,000 Processing on 11 Nov 2026
10,500 Bail Hearing on 17 Nov 2026
12,500 Bail on 22 Nov 2026`;

const ajayTracker: PersonalTrackerRecord = {
  id: 12,
  tag: "#AjayAdvocate",
  name: "Ajay Advocate",
  thread_id: 405,
  dashboard_message_id: 999,
  target_budget_paise: 0,
  include_in_monthly: 0,
  status: "ACTIVE",
  created_at: "2026-11-01 09:00:00",
  updated_at: "2026-11-22 10:00:00",
};

describe("Wayfare v4.2.0 — Running Casebook Ledger Parser (Ajay Advocate Note)", () => {
  it("parses the exact Ajay Advocate Expense multi-line note with accurate Cleared, Pending, Deposit, and Note calculations", () => {
    const res = parseLedgerMultiline(AJAY_ADVOCATE_NOTE, { defaultDate: "2026-12-14" });

    expect(res.skippedLines).toEqual(["Ajay Advocate Expense"]);
    expect(res.items).toHaveLength(11);

    const cleared = res.items.filter((i) => i.kind === "EXPENSE" && i.status === "CLEARED");
    const pending = res.items.filter((i) => i.kind === "EXPENSE" && i.status === "PENDING");
    const deposits = res.items.filter((i) => i.kind === "DEPOSIT");
    const notes = res.items.filter((i) => i.kind === "NOTE");

    expect(cleared).toHaveLength(3);
    expect(pending).toHaveLength(6);
    expect(deposits).toHaveLength(1);
    expect(notes).toHaveLength(1);

    const clearedPaise = cleared.reduce((s, i) => s + i.amountPaise, 0);
    const pendingPaise = pending.reduce((s, i) => s + i.amountPaise, 0);
    const totalExpensesPaise = clearedPaise + pendingPaise;
    const depositedPaise = deposits.reduce((s, i) => s + i.amountPaise, 0);

    expect(clearedPaise).toBe(3950000); // ₹39,500
    expect(pendingPaise).toBe(6000000); // ₹60,000
    expect(totalExpensesPaise).toBe(9950000); // ₹99,500
    expect(depositedPaise).toBe(5000000); // +₹50,000
    expect(depositedPaise - totalExpensesPaise).toBe(-4950000); // -₹49,500 net deficit
    expect(depositedPaise - pendingPaise).toBe(-1000000); // -₹10,000 short on pending

    expect(notes[0]).toMatchObject({
      kind: "NOTE",
      status: "NOTE",
      amountPaise: 0,
      description: "Kochi Train",
      entryDate: "2025-09-16",
      hasExplicitDate: true,
    });

    expect(deposits[0]).toMatchObject({
      kind: "DEPOSIT",
      status: "DEPOSIT",
      amountPaise: 5000000,
      entryDate: "2026-11-11",
      hasExplicitDate: true,
    });
    expect(deposits[0].description.toLowerCase()).toContain("mom");

    expect(pending[0]).toMatchObject({
      amountPaise: 450000,
      description: "Clerk Fee",
      entryDate: "2025-10-19",
    });
    expect(pending[5]).toMatchObject({
      amountPaise: 1250000,
      description: "Bail",
      entryDate: "2026-11-22",
    });
  });

  it("extracts explicit dates across Day-Month-Year, on-prefixed, ISO, and DD/MM/YYYY formats", () => {
    expect(parseExplicitDateFromText("16 Sept 2025 Kochi Train")).toEqual({
      date: "2025-09-16",
      stripped: "Kochi Train",
    });
    expect(parseExplicitDateFromText("4,500 Clerk Fee on 19 Oct 2025")).toEqual({
      date: "2025-10-19",
      stripped: "4,500 Clerk Fee",
    });
    expect(parseExplicitDateFromText("2026-11-22 12,500 Bail")).toEqual({
      date: "2026-11-22",
      stripped: "12,500 Bail",
    });
    expect(parseExplicitDateFromText("19/10/2025 4500 Clerk Fee")).toEqual({
      date: "2025-10-19",
      stripped: "4500 Clerk Fee",
    });
  });
});

describe("Wayfare v4.2.0 — Running Ledger Cards, Keyboards & Live Telegram <tg-time>", () => {
  const sampleEntries: TrackerEntryRecord[] = [
    {
      id: "TX-11111111",
      expense_date: "2026-11-22",
      category: "Other",
      description: "Bail",
      amount_paise: 1250000,
      payment_method: "UPI",
      has_receipt: false,
      kind: "EXPENSE",
      ledger_status: "PENDING",
    },
    {
      id: "LDP-22222222",
      expense_date: "2026-11-11",
      category: "General",
      description: "Deposited by Mom",
      amount_paise: 5000000,
      payment_method: "UPI",
      has_receipt: false,
      kind: "DEPOSIT",
      ledger_status: "DEPOSIT",
    },
    {
      id: "TX-33333333",
      expense_date: "2026-11-01",
      category: "Other",
      description: "Clerk Fee",
      amount_paise: 2500000,
      payment_method: "UPI",
      has_receipt: false,
      kind: "EXPENSE",
      ledger_status: "CLEARED",
    },
    {
      id: "LNT-44444444",
      expense_date: "2025-09-16",
      category: "General",
      description: "Kochi Train",
      amount_paise: 0,
      payment_method: "UPI",
      has_receipt: false,
      kind: "NOTE",
      ledger_status: "NOTE",
    },
  ];

  const ajaySummary: TrackerSummary = {
    tracker: ajayTracker,
    totalPaise: 9950000,
    thisMonthPaise: 2800000,
    entryCount: 11,
    firstDate: "2025-09-16",
    lastDate: "2026-11-22",
    recentEntries: sampleEntries,
    clearedPaise: 3950000,
    clearedCount: 3,
    pendingPaise: 6000000,
    pendingCount: 6,
    depositedPaise: 5000000,
    depositCount: 1,
    noteCount: 1,
    netBalancePaise: -4950000,
    pendingVsDepositPaise: -1000000,
  };

  it("renders multi-word ledger name, Standalone status, Cleared/Pending/Deposited/Net calculations, and entry detail cards", () => {
    const dash = renderTrackerDashboardCard(ajaySummary);
    expect(dash).toContain("Ajay Advocate");
    expect(dash).toContain("Standalone");
    expect(dash).toContain("Total Expenses");
    expect(dash).toContain("₹99,500.00");
    expect(dash).toContain("Cleared (3)");
    expect(dash).toContain("₹39,500.00");
    expect(dash).toContain("Pending (6)");
    expect(dash).toContain("₹60,000.00");
    expect(dash).toContain("Deposited (1)");
    expect(dash).toContain("+₹50,000.00");
    expect(dash).toContain("Net Deficit");
    expect(dash).toContain("-₹49,500.00");
    expect(dash).toContain("Pending vs Dep");
    expect(dash).toContain("₹10,000.00 short");
    expect(dash).toContain("[Deposit]");
    expect(dash).toContain("[Note]");
    expect(dash).toContain("[Cleared]");
    expect(dash).toContain("[Pending]");

    const linkedDash = renderTrackerDashboardCard({
      ...ajaySummary,
      tracker: { ...ajayTracker, include_in_monthly: 1 },
    });
    expect(linkedDash).toContain("Connected");
    expect(linkedDash).toContain("Linked to Monthly");

    const overview = renderTrackersOverviewCard([
      {
        ...ajayTracker,
        total_paise: 9950000,
        cleared_paise: 3950000,
        pending_paise: 6000000,
        deposited_paise: 5000000,
        entry_count: 11,
        last_entry_date: "2026-11-22",
      },
    ]);
    expect(overview).toContain("<b>Ajay Advocate</b>");
    expect(overview).toContain("+₹50k dep");

    const detail = renderTrackerEntryDetailCard({ tracker: ajayTracker, entry: sampleEntries[0] });
    expect(detail).toContain("Expense · Pending");
    expect(detail).toContain("TX-11111111");

    const hist = renderTrackerHistoryCard({
      tracker: ajayTracker,
      entries: sampleEntries,
      totalCount: 4,
      totalPaise: 3750000,
      clearedPaise: 2500000,
      pendingPaise: 1250000,
      depositedPaise: 5000000,
      filter: "ALL",
      page: 1,
      totalPages: 1,
    });
    expect(hist).toContain("Ajay Advocate");
    expect(hist).toContain("All Entries");

    const parsed = parseLedgerMultiline(AJAY_ADVOCATE_NOTE, { defaultDate: "2026-12-14" });
    const preview = renderLedgerImportPreviewCard({
      tracker: ajayTracker,
      items: parsed.items,
      skippedLines: parsed.skippedLines,
    });
    expect(preview).toContain("Review Ledger Import");
    expect(preview).toContain("₹99,500.00");
    expect(preview).toContain("+₹50,000.00");
    expect(preview).toContain("Ajay Advocate Expense");

    expect(renderLedgerEntryPromptCard({ tracker: ajayTracker, mode: "EXPENSE" })).toContain("Add Expense");
    expect(renderLedgerEntryPromptCard({ tracker: ajayTracker, mode: "DEPOSIT" })).toContain("Add Deposit");
    expect(renderLedgerEntryPromptCard({ tracker: ajayTracker, mode: "NOTE" })).toContain("Add Note or Paste List");
  });

  it("verifies all Running Ledger keyboards have ZERO emojis and <= 64B callback_data", () => {
    const boards: [string, InlineKeyboardMarkup][] = [
      ["trackersOverviewKeyboard", trackersOverviewKeyboard([{ ...ajayTracker, total_paise: 9950000 }], 1)],
      ["trackerDashboardKeyboard(off)", trackerDashboardKeyboard(ajayTracker, true)],
      ["trackerDashboardKeyboard(on)", trackerDashboardKeyboard({ ...ajayTracker, include_in_monthly: 1 }, false)],
      [
        "trackerHistoryKeyboard",
        trackerHistoryKeyboard({
          trackerId: 12,
          page: 1,
          totalPages: 3,
          filter: "PENDING",
          entries: sampleEntries,
        }),
      ],
      [
        "trackerEntryDetailKeyboard(pending)",
        trackerEntryDetailKeyboard({
          trackerId: 12,
          entry: sampleEntries[0],
          page: 1,
          filter: "ALL",
        }),
      ],
      [
        "trackerEntryDetailKeyboard(cleared)",
        trackerEntryDetailKeyboard({
          trackerId: 12,
          entry: sampleEntries[2],
          page: 1,
          filter: "CLEARED",
        }),
      ],
      [
        "trackerEntryDetailKeyboard(deposit)",
        trackerEntryDetailKeyboard({
          trackerId: 12,
          entry: sampleEntries[1],
          page: 1,
          filter: "DEPOSIT",
        }),
      ],
      ["ledgerImportConfirmKeyboard", ledgerImportConfirmKeyboard("ACT-12345678", 11)],
    ];

    for (const [name, markup] of boards) {
      for (const row of markup.inline_keyboard) {
        for (const btn of row) {
          expect(EMOJI_PATTERN.test(btn.text), `${name}: "${btn.text}" has emoji`).toBe(false);
          if (btn.callback_data) {
            const bytes = new TextEncoder().encode(btn.callback_data).length;
            expect(bytes, `${name}: "${btn.callback_data}" > 64B`).toBeLessThanOrEqual(64);
          }
        }
      }
    }

    const standaloneLabels = trackerDashboardKeyboard(ajayTracker, true)
      .inline_keyboard.flat()
      .map((b) => b.text);
    expect(standaloneLabels).toContain("+ Expense");
    expect(standaloneLabels).toContain("+ Deposit");
    expect(standaloneLabels).toContain("+ Note/Paste");
    expect(standaloneLabels).toContain("Link Balance: Off");

    const linkedLabels = trackerDashboardKeyboard({ ...ajayTracker, include_in_monthly: 1 }, true)
      .inline_keyboard.flat()
      .map((b) => b.text);
    expect(linkedLabels).toContain("Link Balance: On");
  });

  it("renders official Telegram <tg-time unix=\"...\" format=\"r\"> tags on all 5 live cards", () => {
    const tag = formatTelegramUpdatedTime(1765728000_000);
    expect(tag).toMatch(/^<tg-time unix="1765728000" format="r">.*<\/tg-time>$/);

    const TG_TIME_RE = /<tg-time unix="\d+" format="r">[^<]+<\/tg-time>/;

    const dash = renderMonthlyDashboardCard({
      yearMonth: "2026-12",
      pocketPaise: 1000000,
      spendCapPaise: 0,
      personalPaise: 200000,
      personalCount: 2,
      alreadyPaidPaise: 0,
      alreadyPaidCount: 0,
      tripSharePaise: 0,
      activeTripsCount: 0,
      daysLeft: 10,
      topCategories: [],
    });
    const home = renderStartCard(true, {
      yearMonth: "2026-12",
      pocketPaise: 1000000,
      spendCapPaise: 0,
      personalPaise: 200000,
      personalCount: 2,
      alreadyPaidPaise: 0,
      alreadyPaidCount: 0,
      tripSharePaise: 0,
      activeEventsCount: 0,
      activeLedgersCount: 1,
      owedToYouPaise: 0,
      owedOpenCount: 0,
      linkedMirrorsCount: 0,
      daysLeft: 10,
    });
    const pool = renderPoolStatusCard({
      eventId: 1,
      tag: "#Goa",
      custodianName: "@owner",
      memberNames: ["@owner", "Jo"],
      targetBudget: 0,
      totalDeposited: 100000,
      depositedUpi: 100000,
      depositedCash: 0,
      totalSpent: 100000,
      kittySpent: 100000,
      kittySpentUpi: 100000,
      kittySpentCash: 0,
      upiLeft: 0,
      cashLeft: 0,
      remainingLiquidity: 0,
      ledgerVersion: 1,
    });
    const settle = renderSettlementOverviewCard({
      eventTag: "#Goa",
      totalSpendPaise: 100000,
      memberLabels: ["@owner", "Jo"],
      transfers: [],
      parityDeltaPaise: 0,
    });
    const ledgerCard = renderTrackerDashboardCard(ajaySummary);

    for (const card of [dash, home, pool, settle, ledgerCard]) {
      expect(card).toMatch(TG_TIME_RE);
    }
  });
});

describe("Wayfare v4.2.0 — Security & Hardening Regression Checks", () => {
  it("neutralizes spreadsheet formula prefixes in CSV text cells while keeping numeric INR clean", () => {
    const trackerCsv = buildTrackerCsv("=Ajay Advocate", [
      {
        id: "TX-1",
        expense_date: "2026-11-11",
        entry_kind: "EXPENSE",
        ledger_status: "CLEARED",
        category: "Other",
        description: "=CMD|' /C calc'!A0",
        payment_method: "UPI",
        amount_paise: 2500000,
        has_receipt: false,
      },
      {
        id: "LDP-1",
        expense_date: "2026-11-11",
        entry_kind: "DEPOSIT",
        ledger_status: "DEPOSIT",
        category: "General",
        description: "+Deposited by @Mom",
        payment_method: "UPI",
        amount_paise: 5000000,
        has_receipt: false,
      },
    ]);

    expect(trackerCsv).toContain("ID,Date,Ledger,Type,Status,Category,Description,Method,Receipt,Amount (INR)");
    expect(trackerCsv).toContain("'=Ajay Advocate");
    expect(trackerCsv).toContain("'=CMD");
    expect(trackerCsv).toContain("'+Deposited by @Mom");
    expect(trackerCsv).toContain(",-25000.00");
    expect(trackerCsv).toContain(",50000.00");

    const personalCsv = buildPersonalCsv([
      {
        id: "TX-2",
        expense_date: "2026-12-01",
        scope: "Personal",
        category: "Food",
        description: "@SUM(A1:A9)",
        paid_by: "You",
        source: "PERSONAL",
        method: "CASH",
        amount_paise: 45000,
      },
    ]);
    expect(personalCsv).toContain("'@SUM(A1:A9)");
    expect(personalCsv).toContain(",450.00");
  });

  it("does not misparse ordinals like '2nd' as rupee amounts in manual reminders", () => {
    expect(parseManualReminderText("renew metro pass on 2nd")).toEqual({
      amountPaise: 0,
      title: "renew metro pass on 2nd",
    });
    expect(parseManualReminderText("1200 electricity bill")).toEqual({
      amountPaise: 120000,
      title: "electricity bill",
    });
    expect(parseManualReminderText("pay rent 15k")).toEqual({
      amountPaise: 1500000,
      title: "pay rent",
    });
  });

  it("resolves exact person_key first and flags ambiguous prefix matches in IousRepo", async () => {
    const openRows = [
      { id: "IOU-1", person_key: "jo", person_label: "Jo", amount_paise: 10000, paid_paise: 0 },
      { id: "IOU-2", person_key: "john", person_label: "John", amount_paise: 20000, paid_paise: 0 },
      { id: "IOU-3", person_key: "joseph", person_label: "Joseph", amount_paise: 30000, paid_paise: 0 },
    ];
    const mockDb = {
      prepare: (sql: string) => ({
        bind: (...args: unknown[]) => ({
          all: async () => {
            if (sql.includes("person_key = ?")) {
              const key = String(args[0]);
              return { results: openRows.filter((r) => r.person_key === key) };
            }
            if (sql.includes("person_key LIKE ?")) {
              const prefix = String(args[0]).replace(/%$/, "");
              return { results: openRows.filter((r) => r.person_key.startsWith(prefix)) };
            }
            return { results: openRows };
          },
          run: async () => ({ success: true, meta: { changes: 0 } }),
        }),
        all: async () => ({ results: openRows }),
        run: async () => ({ success: true, meta: { changes: 0 } }),
      }),
      batch: async () => [],
    } as unknown as D1Database;

    const repo = new IousRepo(mockDb);
    // Exact match wins over prefix neighbors
    const exact = await repo.resolveOpenPersonForRepayment("Jo");
    expect(exact.status).toBe("MATCH");
    if (exact.status === "MATCH") {
      expect(exact.personKey).toBe("jo");
      expect(exact.personLabel).toBe("Jo");
      expect(exact.ious).toHaveLength(1);
    }

    // Ambiguous prefix returns AMBIGUOUS instead of silently settling another person
    const amb = await repo.resolveOpenPersonForRepayment("j");
    expect(amb.status).toBe("AMBIGUOUS");
    if (amb.status === "AMBIGUOUS") {
      expect(amb.candidates).toEqual(["Jo", "John", "Joseph"]);
    }

    // Unique prefix matches cleanly
    const uniq = await repo.resolveOpenPersonForRepayment("jos");
    expect(uniq.status).toBe("MATCH");
    if (uniq.status === "MATCH") {
      expect(uniq.personKey).toBe("joseph");
      expect(uniq.personLabel).toBe("Joseph");
    }
  });

  it("computes uncapped totalPaise in getPersonalPeriodEntries even when display rows exceed LIMIT 50", async () => {
    const fiftyRows = Array.from({ length: 50 }, (_, idx) => ({
      expense_date: "2026-12-01",
      category: "Food",
      description: `Item ${idx}`,
      amount_paise: 10000,
      payment_method: "UPI",
      already_paid: 0,
    }));
    const batch = vi.fn(async (stmts: unknown[]) => {
      if (stmts.length === 2) {
        return [
          { results: fiftyRows },
          { results: [{ total_paise: 750000 }] },
        ];
      }
      return stmts.map(() => ({ results: [], success: true, meta: { changes: 0 } }));
    });
    const mockDb = {
      prepare: () => ({
        bind: () => ({
          all: async () => ({ results: [] }),
          first: async () => null,
          run: async () => ({ success: true, meta: { changes: 0 } }),
        }),
        all: async () => ({ results: [] }),
        first: async () => null,
        run: async () => ({ success: true, meta: { changes: 0 } }),
      }),
      batch,
    } as unknown as D1Database;

    const repo = new LedgerRepo(mockDb);
    const res = await repo.getPersonalPeriodEntries("2026-12-01", "2026-12-31");
    expect(res.entries).toHaveLength(50);
    expect(res.totalPaise).toBe(750000);
  });

  it("batches credit insert and pocket balance update atomically in BalanceRepo.create", async () => {
    const batchCalls: unknown[][] = [];
    const batch = vi.fn(async (stmts: unknown[]) => {
      batchCalls.push(stmts);
      return stmts.map(() => ({ success: true, results: [], meta: { changes: 1 } }));
    });
    const mockDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ year_month: "2026-12", pocket_paise: 1000000, spend_cap_paise: 0 }),
          all: async () => ({ results: [] }),
          run: async () => ({ success: true, meta: { changes: 1 } }),
        }),
        first: async () => ({ year_month: "2026-12", pocket_paise: 1000000, spend_cap_paise: 0 }),
        all: async () => ({ results: [] }),
        run: async () => ({ success: true, meta: { changes: 1 } }),
      }),
      batch,
    } as unknown as D1Database;

    const repo = new BalanceRepo(mockDb);
    await repo.create({
      yearMonth: "2026-12",
      amountPaise: 500000,
      paymentMethod: "UPI",
      note: "Pocket Money",
      creditDate: "2026-12-14",
    });
    expect(batchCalls.length).toBeGreaterThanOrEqual(1);
    const lastBatch = batchCalls[batchCalls.length - 1];
    expect(lastBatch).toHaveLength(2);
  });
});
