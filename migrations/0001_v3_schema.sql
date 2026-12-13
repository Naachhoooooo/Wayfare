-- Wayfare v3.0 — Cloudflare D1 (SQLite) Production Schema
-- All monetary amounts are stored in signed integer paise (₹1.00 = 100 paise).

CREATE TABLE IF NOT EXISTS workspace_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    supergroup_id TEXT UNIQUE,
    topic_dashboard INTEGER,
    topic_personal INTEGER,
    topic_receipts INTEGER,
    topic_audit_log INTEGER,
    topic_reminders INTEGER,
    dashboard_message_id INTEGER,
    tone TEXT NOT NULL DEFAULT 'MINIMAL' CHECK (tone IN ('MINIMAL', 'BOLD', 'GENZ')),
    bot_username TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO workspace_config (id, tone) VALUES (1, 'MINIMAL');

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id INTEGER UNIQUE NOT NULL,
    username TEXT,
    first_name TEXT NOT NULL,
    reminder_opt_in INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS monthly_budgets (
    year_month TEXT PRIMARY KEY, -- 'YYYY-MM' in IST
    pocket_paise INTEGER NOT NULL DEFAULT 0 CHECK (pocket_paise >= 0),
    spend_cap_paise INTEGER NOT NULL DEFAULT 0 CHECK (spend_cap_paise >= 0),
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS category_budgets (
    year_month TEXT NOT NULL,
    category TEXT NOT NULL,
    cap_paise INTEGER NOT NULL CHECK (cap_paise > 0),
    warned_80 INTEGER NOT NULL DEFAULT 0,
    warned_100 INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (year_month, category)
);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tag TEXT NOT NULL,
    name TEXT NOT NULL,
    thread_id INTEGER UNIQUE NOT NULL,
    custodian_participant_id INTEGER,
    target_budget_paise INTEGER NOT NULL DEFAULT 0 CHECK (target_budget_paise >= 0),
    ledger_version INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CLOSED', 'ARCHIVED')),
    last_kitty_alert_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS event_participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('USER', 'VIRTUAL')),
    user_id INTEGER REFERENCES users(id),
    display_name TEXT NOT NULL,
    alias TEXT NOT NULL, -- lowercase unique handle per event
    mute_reminders INTEGER NOT NULL DEFAULT 0,
    last_reminded_at DATETIME,
    is_active INTEGER NOT NULL DEFAULT 1,
    joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (event_id, alias)
);

CREATE TABLE IF NOT EXISTS event_seen_users (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (event_id, user_id)
);

CREATE TABLE IF NOT EXISTS event_mirrors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER UNIQUE NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    mirror_chat_id TEXT UNIQUE NOT NULL,
    mirror_title TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'READ_ONLY' CHECK (mode IN ('READ_ONLY', 'COLLAB')),
    is_active INTEGER NOT NULL DEFAULT 1,
    last_notice_msg_id INTEGER,
    last_notice_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY, -- 8-char base-32: 'TX-84K2A9P3'
    event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
    paid_by_participant_id INTEGER REFERENCES event_participants(id),
    created_by_user_id INTEGER NOT NULL REFERENCES users(id),
    payment_source TEXT NOT NULL DEFAULT 'PERSONAL' CHECK (payment_source IN ('PERSONAL', 'KITTY')),
    payment_method TEXT NOT NULL DEFAULT 'UPI' CHECK (payment_method IN ('UPI', 'CASH', 'CARD')),
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    is_personal INTEGER NOT NULL DEFAULT 0,
    split_mode TEXT NOT NULL DEFAULT 'ALL' CHECK (split_mode IN ('ALL', 'CUSTOM')),
    expense_date TEXT NOT NULL, -- 'YYYY-MM-DD' in IST
    approval_status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (approval_status IN ('APPROVED', 'PENDING', 'REJECTED')),
    parent_tx_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
    receipt_file_id TEXT,
    receipt_kind TEXT CHECK (receipt_kind IN ('PHOTO', 'DOCUMENT')),
    receipt_topic_msg_id INTEGER,
    mirror_receipt_msg_id INTEGER,
    last_mirror_rcpt_at INTEGER, -- Unix epoch seconds (60s dedup)
    source_chat_id TEXT,
    source_thread_id INTEGER,
    source_message_id INTEGER,
    mirror_message_id INTEGER,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS transaction_splits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    participant_id INTEGER NOT NULL REFERENCES event_participants(id),
    amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
    UNIQUE (transaction_id, participant_id)
);

CREATE TABLE IF NOT EXISTS pool_deposits (
    id TEXT PRIMARY KEY, -- 'DEP-XXXXXXXX'
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    participant_id INTEGER NOT NULL REFERENCES event_participants(id),
    payment_method TEXT NOT NULL DEFAULT 'UPI' CHECK (payment_method IN ('UPI', 'CASH')),
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    source_message_id INTEGER,
    mirror_message_id INTEGER,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS kitty_swaps (
    id TEXT PRIMARY KEY, -- 'SWP-XXXXXXXX'
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    from_method TEXT NOT NULL CHECK (from_method IN ('UPI', 'CASH')),
    to_method TEXT NOT NULL CHECK (to_method IN ('UPI', 'CASH')),
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    source_message_id INTEGER,
    mirror_message_id INTEGER,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    CHECK (from_method != to_method)
);

CREATE TABLE IF NOT EXISTS budget_adjustments (
    id TEXT PRIMARY KEY, -- 'ADJ-XXXXXXXX'
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    delta_paise INTEGER NOT NULL,
    actual_delta_paise INTEGER NOT NULL,
    previous_budget_paise INTEGER NOT NULL,
    new_budget_paise INTEGER NOT NULL,
    source_message_id INTEGER,
    mirror_message_id INTEGER,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settlements (
    id TEXT PRIMARY KEY, -- 'SET-XXXXXXXX'
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    from_participant_id INTEGER NOT NULL REFERENCES event_participants(id),
    to_participant_id INTEGER NOT NULL REFERENCES event_participants(id),
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SETTLED', 'SUPERSEDED')),
    is_muted INTEGER NOT NULL DEFAULT 0,
    ledger_version INTEGER NOT NULL,
    settled_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
    settlement_id TEXT REFERENCES settlements(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'MANUAL' CHECK (kind IN ('MANUAL', 'SPLIT_NUDGE', 'POOL_ALERT', 'BUDGET_ALERT')),
    title TEXT NOT NULL,
    amount_paise INTEGER NOT NULL DEFAULT 0,
    is_cleared INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    actor_user_id INTEGER NOT NULL,
    ref_type TEXT, -- 'TX' | 'DEP' | 'SWP' | 'ADJ' | 'EVENT' | 'SET'
    ref_id TEXT,
    details TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS pending_actions (
    token TEXT PRIMARY KEY,
    action_type TEXT NOT NULL, -- 'CAP' | 'WIPE' | 'HARDWIPE' | 'MIRROR_PAIR' | 'RECEIPT_VERIFY' | 'SHORTFALL'
    actor_telegram_id INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS processed_updates (
    update_id INTEGER PRIMARY KEY,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS job_runs (
    job_key TEXT PRIMARY KEY, -- e.g. 'digest:2026-10'
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- High-leverage covering indexes only (minimizes D1 write amplification)
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_tag_lower ON events(LOWER(tag));
CREATE INDEX IF NOT EXISTS idx_events_status ON events(status);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(LOWER(username));
CREATE INDEX IF NOT EXISTS idx_ep_event_active ON event_participants(event_id, is_active);
CREATE INDEX IF NOT EXISTS idx_ep_user ON event_participants(user_id);
CREATE INDEX IF NOT EXISTS idx_seen_users_user ON event_seen_users(user_id, last_seen_at);
CREATE INDEX IF NOT EXISTS idx_mirrors_chat_active ON event_mirrors(mirror_chat_id, is_active);
CREATE INDEX IF NOT EXISTS idx_tx_personal_date ON transactions(is_personal, is_active, approval_status, expense_date);
CREATE INDEX IF NOT EXISTS idx_tx_event_active ON transactions(event_id, is_active, approval_status);
CREATE INDEX IF NOT EXISTS idx_splits_tx ON transaction_splits(transaction_id);
CREATE INDEX IF NOT EXISTS idx_splits_part ON transaction_splits(participant_id);
CREATE INDEX IF NOT EXISTS idx_dep_event_active ON pool_deposits(event_id, is_active);
CREATE INDEX IF NOT EXISTS idx_swaps_event_active ON kitty_swaps(event_id, is_active);
CREATE INDEX IF NOT EXISTS idx_adj_event ON budget_adjustments(event_id);
CREATE INDEX IF NOT EXISTS idx_set_event_status ON settlements(event_id, status);
CREATE INDEX IF NOT EXISTS idx_set_status_created ON settlements(status, created_at);
CREATE INDEX IF NOT EXISTS idx_rem_settlement ON reminders(settlement_id);
CREATE INDEX IF NOT EXISTS idx_pending_expires ON pending_actions(expires_at);
CREATE INDEX IF NOT EXISTS idx_processed_at ON processed_updates(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_logs(created_at);
