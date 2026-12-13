-- Wayfare v3.10.0 — Personal Balance Top-ups / Credits Ledger
-- Integer-paise accurate balance credits that automatically increment monthly_budgets.pocket_paise.

CREATE TABLE IF NOT EXISTS balance_credits (
  id TEXT PRIMARY KEY,
  year_month TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  payment_method TEXT NOT NULL DEFAULT 'UPI' CHECK (payment_method IN ('UPI', 'CASH', 'CARD')),
  note TEXT NOT NULL,
  credit_date TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  source_chat_id TEXT,
  source_message_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_balance_credits_ym ON balance_credits(year_month, is_active);
