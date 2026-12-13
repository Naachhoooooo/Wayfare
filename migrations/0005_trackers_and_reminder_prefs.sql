-- Wayfare v3.12.0 — Personal Trackers, Reminder Cadence Preferences & Actionable Reminders
-- Note: Repository schema guards also auto-bootstrap these columns/tables safely on first run.

ALTER TABLE workspace_config ADD COLUMN reminder_cadence_hours INTEGER NOT NULL DEFAULT 72;
ALTER TABLE workspace_config ADD COLUMN iou_reminders_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE workspace_config ADD COLUMN reminders_settings_message_id INTEGER;

ALTER TABLE personal_ious ADD COLUMN last_reminded_at DATETIME;
ALTER TABLE personal_ious ADD COLUMN snoozed_until DATETIME;

ALTER TABLE reminders ADD COLUMN iou_id TEXT;
ALTER TABLE reminders ADD COLUMN snoozed_until DATETIME;
ALTER TABLE reminders ADD COLUMN last_reminded_at DATETIME;

CREATE TABLE IF NOT EXISTS personal_trackers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tag TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  thread_id INTEGER UNIQUE,
  target_budget_paise INTEGER NOT NULL DEFAULT 0,
  include_in_monthly INTEGER NOT NULL DEFAULT 1,
  dashboard_message_id INTEGER,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE transactions ADD COLUMN tracker_id INTEGER REFERENCES personal_trackers(id) ON DELETE SET NULL;
ALTER TABLE tx_drafts ADD COLUMN tracker_id INTEGER REFERENCES personal_trackers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_tx_tracker
  ON transactions(tracker_id, is_active, expense_date DESC);

CREATE INDEX IF NOT EXISTS idx_trackers_status
  ON personal_trackers(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_reminders_open
  ON reminders(is_cleared, kind, snoozed_until);
