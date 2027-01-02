-- Airtime and data bought by staff from their Wallet, through VTpass.
CREATE TABLE IF NOT EXISTS airtime (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  kind TEXT NOT NULL,                 -- airtime | data
  network TEXT NOT NULL,              -- mtn | airtel | glo | 9mobile
  phone TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL,
  plan_code TEXT,
  plan_name TEXT,
  request_id TEXT NOT NULL UNIQUE,    -- the reference VTpass knows it by
  status TEXT NOT NULL DEFAULT 'sending', -- sending | delivered | pending | refunded
  provider_ref TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_airtime_staff ON airtime(staff_id, created_at);
CREATE INDEX IF NOT EXISTS idx_airtime_status ON airtime(status);
