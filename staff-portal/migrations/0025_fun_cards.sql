-- "Did you know?" and fun cards that Management send to staff.
CREATE TABLE IF NOT EXISTS fun_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('company','joke','curiosity')),
  topic TEXT NOT NULL DEFAULT '',
  emoji TEXT NOT NULL DEFAULT '',
  style TEXT NOT NULL DEFAULT '',
  question TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','suggested','off')),
  source TEXT NOT NULL DEFAULT 'default',
  sent_count INTEGER NOT NULL DEFAULT 0,
  last_sent_at TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fun_cards_status ON fun_cards(status, kind);
CREATE TABLE IF NOT EXISTS fun_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL,
  slot TEXT NOT NULL UNIQUE,
  sent_by INTEGER,
  recipients INTEGER NOT NULL DEFAULT 0,
  pushed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fun_sends_card ON fun_sends(card_id);
CREATE TABLE IF NOT EXISTS fun_reactions (
  send_id INTEGER NOT NULL,
  staff_id INTEGER NOT NULL,
  emoji TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (send_id, staff_id)
);
CREATE TABLE IF NOT EXISTS fun_seen (
  staff_id INTEGER PRIMARY KEY,
  last_send_id INTEGER NOT NULL DEFAULT 0
);
