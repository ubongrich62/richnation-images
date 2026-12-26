-- Each staff member's own borrowing: Management decides who may borrow, their limit and repayment time.
-- The limit grows when loans are paid back on time.
ALTER TABLE staff ADD COLUMN loan_eligible INTEGER NOT NULL DEFAULT 0;
ALTER TABLE staff ADD COLUMN loan_limit_kobo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE staff ADD COLUMN loan_max_months INTEGER NOT NULL DEFAULT 1;
ALTER TABLE staff ADD COLUMN loan_cap_kobo INTEGER NOT NULL DEFAULT 0;      -- the most the limit can grow to (0 = no ceiling)
ALTER TABLE staff ADD COLUMN loan_on_time INTEGER NOT NULL DEFAULT 0;       -- loans paid back on time
ALTER TABLE staff ADD COLUMN loan_late INTEGER NOT NULL DEFAULT 0;          -- loans paid back late
ALTER TABLE staff ADD COLUMN loan_late_streak INTEGER NOT NULL DEFAULT 0;   -- late loans in a row
ALTER TABLE staff ADD COLUMN loan_note TEXT NOT NULL DEFAULT '';            -- Management's note (staff do not see it)
ALTER TABLE loans ADD COLUMN late_months INTEGER NOT NULL DEFAULT 0;        -- months a repayment was not made by its due date
ALTER TABLE loans ADD COLUMN last_late_month TEXT;
ALTER TABLE loans ADD COLUMN last_reminder TEXT;
-- Repayments paid by card, bank transfer or USSD through Paystack, into the company account.
CREATE TABLE IF NOT EXISTS loan_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  loan_id INTEGER NOT NULL REFERENCES loans(id),
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  reference TEXT NOT NULL UNIQUE,
  amount_kobo INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | paid | failed
  paid_kobo INTEGER NOT NULL DEFAULT 0,
  channel TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_loan_payments_staff ON loan_payments(staff_id, created_at);
