-- Wayfare v3.7 — Personal Receivables / IOU Ledger ("Owed to You")
-- All monetary amounts are stored in signed integer paise (₹1.00 = 100 paise).

CREATE TABLE IF NOT EXISTS personal_ious (
    id TEXT PRIMARY KEY, -- 'IOU-XXXXXXXX'
    person_key TEXT NOT NULL, -- normalized lowercase key (e.g. 'jo', 'viz')
    person_label TEXT NOT NULL, -- display label (e.g. 'Jo', '@viz')
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    paid_paise INTEGER NOT NULL DEFAULT 0 CHECK (paid_paise >= 0),
    payment_method TEXT NOT NULL DEFAULT 'UPI' CHECK (payment_method IN ('UPI', 'CASH', 'CARD')),
    note TEXT NOT NULL,
    lent_date TEXT NOT NULL, -- 'YYYY-MM-DD' in IST
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SETTLED', 'VOID')),
    settled_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_ious_status_person ON personal_ious(status, person_key, created_at);
