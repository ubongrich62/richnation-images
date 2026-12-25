-- Daily Word & Greetings: the message library and a log of what was sent.
CREATE TABLE IF NOT EXISTS word_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                    -- daily | monday | wednesday | friday | saturday | sunday | special days | birthday | m1w | m1..m11 | anniversary
  ref TEXT NOT NULL DEFAULT '',          -- Bible reference, e.g. "Colossians 3:23"
  verse TEXT NOT NULL DEFAULT '',        -- verse text (Good News Bible)
  title TEXT NOT NULL,
  body TEXT NOT NULL,                    -- may use {name}, {company}, {years}
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','off','suggested')),
  source TEXT NOT NULL DEFAULT 'default', -- default | custom | ai
  last_sent_at TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_word_items_kind ON word_items(kind, status);
CREATE TABLE IF NOT EXISTS word_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slot TEXT NOT NULL UNIQUE,             -- morning:YYYY-MM-DD | evening:YYYY-MM-DD | manual:… | birthday:staff:date …
  kind TEXT NOT NULL,
  item_id INTEGER,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  ref TEXT,
  verse TEXT,
  recipients INTEGER NOT NULL DEFAULT 0,
  source TEXT,
  sent_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
