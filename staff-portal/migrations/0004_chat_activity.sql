-- Step 3 (December 2026): Telegram-style chat and staff activity for Management.
-- Run once on a database created before this step (new installs already have these).
ALTER TABLE messages ADD COLUMN reply_to_id INTEGER;
ALTER TABLE messages ADD COLUMN deleted_at TEXT;
ALTER TABLE staff ADD COLUMN chat_prefs TEXT;          -- JSON: the person's own chat colour, wallpaper and sounds
ALTER TABLE staff ADD COLUMN last_seen_at TEXT;
ALTER TABLE attendance ADD COLUMN clock_in_place TEXT; -- approximate place from the internet connection
ALTER TABLE attendance ADD COLUMN clock_in_lat REAL;   -- exact position, only if the staff member allowed it
ALTER TABLE attendance ADD COLUMN clock_in_lng REAL;
ALTER TABLE attendance ADD COLUMN clock_in_accuracy REAL;

-- One reaction per person per message.
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id INTEGER NOT NULL REFERENCES messages(id),
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  reaction TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (message_id, staff_id)
);

-- Time spent in the portal: a session runs while the portal is open and in use (a gap of 15 minutes starts a new one).
CREATE TABLE IF NOT EXISTS staff_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_active_at TEXT NOT NULL DEFAULT (datetime('now')),
  seconds INTEGER NOT NULL DEFAULT 0,
  pages INTEGER NOT NULL DEFAULT 0,
  ip TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT '',
  is_app INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sessions_staff ON staff_sessions(staff_id, last_active_at);
CREATE INDEX IF NOT EXISTS idx_sessions_start ON staff_sessions(started_at);

-- Pages opened in the portal (what each person spends time on).
CREATE TABLE IF NOT EXISTS staff_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  session_id INTEGER,
  kind TEXT NOT NULL,          -- page | login | clock_in | message
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_activity_staff ON staff_activity(staff_id, id);
CREATE INDEX IF NOT EXISTS idx_activity_time ON staff_activity(created_at);
