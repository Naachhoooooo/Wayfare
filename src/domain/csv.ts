// RFC-4180 CSV Exporter (Personal monthly + Trip ledgers)

function csvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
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
        csvCell(r.id),
        csvCell(r.expense_date),
        csvCell(r.scope),
        csvCell(r.category),
        csvCell(r.description),
        csvCell(r.method),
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
        csvCell(r.id),
        csvCell(r.expense_date),
        csvCell(r.category),
        csvCell(r.description),
        csvCell(r.paid_by),
        csvCell(r.source),
        csvCell(r.method),
        csvCell((r.amount_paise / 100).toFixed(2)),
      ].join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

export interface TrackerCsvRow {
  id: string;
  expense_date: string;
  category: string;
  description: string;
  payment_method: string;
  amount_paise: number;
  has_receipt: boolean;
}

export function buildTrackerCsv(trackerTag: string, rows: TrackerCsvRow[]): string {
  const header = [
    "ID",
    "Date",
    "Tracker",
    "Category",
    "Description",
    "Method",
    "Receipt",
    "Amount (INR)",
  ];
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(
      [
        csvCell(r.id),
        csvCell(r.expense_date),
        csvCell(trackerTag),
        csvCell(r.category),
        csvCell(r.description),
        csvCell(r.payment_method),
        csvCell(r.has_receipt ? "Yes" : "No"),
        csvCell((r.amount_paise / 100).toFixed(2)),
      ].join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}
