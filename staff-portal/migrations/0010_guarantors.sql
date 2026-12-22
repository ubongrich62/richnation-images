-- Guarantors (signed on their own phone through a private link) and the staff member's own signed undertaking.
CREATE TABLE IF NOT EXISTS guarantors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  slot INTEGER NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  token_hash TEXT,
  token_expires INTEGER,
  status TEXT NOT NULL DEFAULT 'invited', -- invited, submitted, approved, rejected
  data TEXT NOT NULL DEFAULT '{}',
  fingerprint TEXT,
  note TEXT,
  submitted_at TEXT,
  decided_by INTEGER,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (staff_id, slot)
);
CREATE INDEX IF NOT EXISTS idx_guarantors_token ON guarantors(token_hash);
CREATE INDEX IF NOT EXISTS idx_guarantors_status ON guarantors(status);
ALTER TABLE staff ADD COLUMN staff_sign_data TEXT;
