-- Wayfare v3.11 — Interactive Transaction Drafts & Universal Pinned Dashboards
-- Additive zero-downtime migration (paired with idempotent runtime schema guards).

ALTER TABLE workspace_config ADD COLUMN dm_chat_id TEXT;
ALTER TABLE workspace_config ADD COLUMN dm_dashboard_message_id INTEGER;

ALTER TABLE events ADD COLUMN dashboard_message_id INTEGER;
ALTER TABLE event_mirrors ADD COLUMN dashboard_message_id INTEGER;

CREATE TABLE IF NOT EXISTS tx_drafts (
    token TEXT PRIMARY KEY, -- 'DFT-XXXXXXXX'
    chat_id TEXT NOT NULL,
    thread_id INTEGER NOT NULL DEFAULT 0,
    actor_telegram_id INTEGER NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('PERSONAL', 'EVENT')),
    event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
    step TEXT NOT NULL CHECK (step IN ('AMOUNT', 'PURPOSE', 'METHOD')),
    amount_paise INTEGER,
    purpose TEXT,
    category TEXT,
    payment_source TEXT NOT NULL DEFAULT 'PERSONAL' CHECK (payment_source IN ('PERSONAL', 'KITTY')),
    payment_method TEXT NOT NULL DEFAULT 'UPI' CHECK (payment_method IN ('UPI', 'CASH', 'CARD')),
    draft_message_id INTEGER,
    expires_at INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_drafts_slot
    ON tx_drafts(chat_id, thread_id, actor_telegram_id);
CREATE INDEX IF NOT EXISTS idx_tx_drafts_expires
    ON tx_drafts(expires_at);
