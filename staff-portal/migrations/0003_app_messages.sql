-- Step 2 (December 2026): phone notifications, messages from management, stored passwords.
-- Run once on a database created before this step (new installs already have these).
ALTER TABLE staff ADD COLUMN password_enc TEXT;
ALTER TABLE staff ADD COLUMN password_updated_at TEXT;

-- Phones / computers that receive notifications (Web Push).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_push_staff ON push_subscriptions(staff_id);

-- Messages and instructions from management to everyone, a department or chosen staff.
CREATE TABLE IF NOT EXISTS directives (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                    -- message | instruction
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL,                -- all | department | staff
  department_id INTEGER,
  due_date TEXT,
  delivery TEXT NOT NULL DEFAULT 'both', -- portal | email | both
  emailed INTEGER NOT NULL DEFAULT 0,    -- how many emails were accepted for sending
  created_by INTEGER NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS directive_recipients (
  directive_id INTEGER NOT NULL REFERENCES directives(id),
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  read_at TEXT,
  done_at TEXT,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (directive_id, staff_id)
);
CREATE INDEX IF NOT EXISTS idx_directive_rcpt_staff ON directive_recipients(staff_id, read_at);
