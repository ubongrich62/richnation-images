-- Main account: each fixed-salary person's monthly salary is put in their Main account once a month,
-- and payment approvers may deduct from it with a written reason. Staff can appeal a deduction once.
CREATE TABLE IF NOT EXISTS salary_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  month TEXT NOT NULL,                   -- YYYY-MM (Lagos)
  amount_kobo INTEGER NOT NULL,
  created_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (staff_id, month)
);
CREATE TABLE IF NOT EXISTS salary_deductions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  month TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL,
  reason TEXT NOT NULL,
  advice TEXT NOT NULL DEFAULT '',       -- how to do better next time
  ledger_id INTEGER,
  status TEXT NOT NULL DEFAULT 'applied', -- applied | appealed | kept | refunded
  appeal TEXT,
  appealed_at TEXT,
  decided_by INTEGER REFERENCES staff(id),
  decision_note TEXT NOT NULL DEFAULT '',
  decided_at TEXT,
  created_by INTEGER NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_deductions_staff ON salary_deductions(staff_id, month);
CREATE INDEX IF NOT EXISTS idx_deductions_status ON salary_deductions(status);
