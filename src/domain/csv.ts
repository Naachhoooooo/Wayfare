// RFC-4180 CSV Exporter (Personal monthly + Trip + Running Casebook ledgers)

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

function csvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

// Neutralizes spreadsheet formula triggers (=, +, -, @, tab, CR) on text fields
export function csvTextCell(value: string | null | undefined): string {
  const s = value === null || value === undefined ? "" : String(value);
  const safe = FORMULA_PREFIX_RE.test(s) ? `'${s}` : s;
  return csvCell(safe);
}

export interface CsvTxRow {
  id: string;
  expense_date: string;
  scope: string;
  category: string;
  description: string;
  paid_by: string;
  source: string;
  method: string;
  amount_paise: number;
  owner_share_paise?: number;
}

export function buildPersonalCsv(rows: CsvTxRow[]): string {
  const header = [
    "ID",
    "Date",
    "Scope",
    "Category",
    "Description",
    "Method",
    "Total (INR)",
    "Your Share (INR)",
  ];
  const lines = [header.join(",")];
  for (const r of rows) {
    const share = r.owner_share_paise ?? r.amount_paise;
    lines.push(
      [
        csvTextCell(r.id),
        csvTextCell(r.expense_date),
        csvTextCell(r.scope),
        csvTextCell(r.category),
        csvTextCell(r.description),
        csvTextCell(r.method),
        csvCell((r.amount_paise / 100).toFixed(2)),
        csvCell((share / 100).toFixed(2)),
      ].join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

export function buildTripCsv(rows: CsvTxRow[]): string {
  const header = [
    "ID",
    "Date",
    "Category",
    "Description",
    "Paid By",
    "Source",
    "Method",
    "Amount (INR)",
  ];
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(
      [
        csvTextCell(r.id),
        csvTextCell(r.expense_date),
        csvTextCell(r.category),
        csvTextCell(r.description),
        csvTextCell(r.paid_by),
        csvTextCell(r.source),
        csvTextCell(r.method),
        csvCell((r.amount_paise / 100).toFixed(2)),
      ].join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

export interface TrackerCsvRow {
  id: string;
  expense_date: string;
  entry_kind?: "EXPENSE" | "DEPOSIT" | "NOTE";
  ledger_status?: "PENDING" | "CLEARED" | "DEPOSIT" | "NOTE";
  category: string;
  description: string;
  payment_method: string;
  amount_paise: number;
  has_receipt: boolean;
}

export function buildTrackerCsv(trackerLabel: string, rows: TrackerCsvRow[]): string {
  const header = [
    "ID",
    "Date",
    "Ledger",
    "Type",
    "Status",
    "Category",
    "Description",
    "Method",
    "Receipt",
    "Amount (INR)",
  ];
  const lines = [header.join(",")];
  for (const r of rows) {
    const kind = r.entry_kind ?? "EXPENSE";
    const status =
      r.ledger_status ??
      (kind === "DEPOSIT" ? "DEPOSIT" : kind === "NOTE" ? "NOTE" : "PENDING");
    const amtStr =
      kind === "NOTE"
        ? "0.00"
        : kind === "DEPOSIT"
          ? (r.amount_paise / 100).toFixed(2)
          : (-Math.abs(r.amount_paise) / 100).toFixed(2);
    lines.push(
      [
        csvTextCell(r.id),
        csvTextCell(r.expense_date),
        csvTextCell(trackerLabel),
        csvTextCell(kind),
        csvTextCell(status),
        csvTextCell(r.category),
        csvTextCell(r.description),
        csvTextCell(r.payment_method),
        csvTextCell(r.has_receipt ? "Yes" : "No"),
        csvCell(amtStr),
      ].join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}
