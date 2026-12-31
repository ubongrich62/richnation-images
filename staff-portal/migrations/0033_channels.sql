-- Company channels (YouTube, Facebook, TikTok, ...) with their figures, and the company's estimated worth.
-- Owner and Admin type the figures; every change is kept as a snapshot so growth can be shown.
CREATE TABLE IF NOT EXISTS channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  name TEXT NOT NULL,
  url TEXT,
  followers INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  posts INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'NGN',
  revenue_month_minor INTEGER NOT NULL DEFAULT 0,
  revenue_total_minor INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  updated_by INTEGER REFERENCES staff(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS channel_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER NOT NULL,
  followers INTEGER NOT NULL,
  views INTEGER NOT NULL,
  posts INTEGER NOT NULL,
  currency TEXT NOT NULL,
  revenue_month_minor INTEGER NOT NULL,
  revenue_total_minor INTEGER NOT NULL,
  set_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_channel_history ON channel_history(channel_id, id);
CREATE TABLE IF NOT EXISTS company_worth (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'NGN',
  note TEXT,
  set_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
