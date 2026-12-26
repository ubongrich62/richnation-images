-- Step 5 (December 2026): currencies. Pay always lands in Naira; other currencies are for showing and entering amounts.
-- Run once on a database created before this step (new installs already have these).
ALTER TABLE staff ADD COLUMN view_currency TEXT NOT NULL DEFAULT 'NGN';
ALTER TABLE staff ADD COLUMN salary_amount REAL;
ALTER TABLE staff ADD COLUMN salary_currency TEXT NOT NULL DEFAULT 'NGN';
ALTER TABLE payments ADD COLUMN fx_currency TEXT;
ALTER TABLE payments ADD COLUMN fx_amount REAL;
ALTER TABLE payments ADD COLUMN fx_rate REAL;
CREATE TABLE IF NOT EXISTS fx_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  currency TEXT NOT NULL,
  naira_per_unit REAL NOT NULL,
  set_by INTEGER NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fx_rates ON fx_rates(currency, id);
