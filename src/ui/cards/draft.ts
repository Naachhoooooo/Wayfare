import { formatINR } from "../../domain/money";
import { DraftStep } from "../../types/domain";
import { escapeHTML, progressBar } from "../html";

export function renderTxDraftCard(params: {
  scopeLabel: string;
  step: DraftStep;
  amountPaise?: number | null;
  purpose?: string | null;
  category?: string | null;
  ledgerTag?: string | null;
  alreadyPaid?: boolean;
  errorHint?: string;
  isEventGroup?: boolean;
}): string {
  const { scopeLabel, step, amountPaise, purpose, category, ledgerTag, alreadyPaid, errorHint, isEventGroup } = params;
  const stepNum = step === "AMOUNT" ? 1 : step === "PURPOSE" ? 2 : 3;
  const stepName = step === "AMOUNT" ? "Amount" : step === "PURPOSE" ? "Purpose" : "Payment Method";
  const bar = progressBar(stepNum / 3, 10);

  const lines: string[] = [
    `<b>Record Expense</b> · <code>${escapeHTML(scopeLabel)}</code>`,
    `<code>${bar}</code>  Step ${stepNum}/3 · ${stepName}`,
    ``,
  ];

  if (amountPaise && amountPaise > 0) {
    lines.push(`Amount: <b>${escapeHTML(formatINR(amountPaise))}</b>`);
  }
  if (purpose) {
    const catSuffix = category ? ` <i>(${escapeHTML(category)})</i>` : "";
    lines.push(`Purpose: <b>${escapeHTML(purpose)}</b>${catSuffix}`);
  }
  if (ledgerTag) {
    lines.push(`Ledger: <b>${escapeHTML(ledgerTag)}</b>`);
  }
  if (step === "METHOD" && alreadyPaid) {
    lines.push(`Balance: <b>Already Paid</b> <i>(counted in spend, skips balance deduction)</i>`);
  }

  if (amountPaise || purpose || ledgerTag || (step === "METHOD" && alreadyPaid)) {
    lines.push(``);
  }

  if (errorHint) {
    lines.push(`<i>${escapeHTML(errorHint)}</i>`, ``);
  }

  if (step === "AMOUNT") {
    lines.push(`Send the amount (e.g. <code>450</code> or <code>1.5k</code>).`);
    if (isEventGroup) {
      lines.push(`<i>Reply to this card or send /add 450 dinner for instant entry.</i>`);
    }
  } else if (step === "PURPOSE") {
    lines.push(`Type the purpose (e.g. <code>Petrol</code>, <code>Dinner</code>) or pick a category below.`);
    if (isEventGroup) {
      lines.push(`<i>Tap a category below or reply directly to this card with a custom purpose.</i>`);
    }
  } else {
    lines.push(`Select a payment method below, or skip to save with default UPI.`);
  }

  return lines.join("\n");
}
