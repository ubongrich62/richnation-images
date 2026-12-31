-- Video meetings: Management books a meeting, invited staff are told, then everyone joins one video call.
CREATE TABLE IF NOT EXISTS meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  agenda TEXT NOT NULL DEFAULT '',
  starts_at TEXT NOT NULL,                 -- UTC, 'YYYY-MM-DD HH:MM:SS'
  duration_min INTEGER NOT NULL DEFAULT 60,
  audience TEXT NOT NULL DEFAULT 'all',    -- all | department | staff
  department_id INTEGER REFERENCES departments(id),
  created_by INTEGER NOT NULL REFERENCES staff(id),
  status TEXT NOT NULL DEFAULT 'scheduled',-- scheduled | live | ended | cancelled
  started_at TEXT,
  ended_at TEXT,
  reminded INTEGER NOT NULL DEFAULT 0,
  mute_seq INTEGER NOT NULL DEFAULT 0,     -- goes up each time the host presses "Mute everyone"
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_meetings_status ON meetings(status, starts_at);
CREATE TABLE IF NOT EXISTS meeting_invites (
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  PRIMARY KEY (meeting_id, staff_id)
);
CREATE INDEX IF NOT EXISTS idx_meeting_invites_staff ON meeting_invites(staff_id);
-- One row each time someone joins (rejoining after a dropped connection adds a row).
CREATE TABLE IF NOT EXISTS meeting_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  tracks TEXT NOT NULL DEFAULT '[]',       -- the names of the tracks this person is sending: audio, video, screen
  mic INTEGER NOT NULL DEFAULT 1,
  cam INTEGER NOT NULL DEFAULT 1,
  hand INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  left_at TEXT,
  removed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_meeting_participants ON meeting_participants(meeting_id, left_at);
CREATE INDEX IF NOT EXISTS idx_meeting_participants_session ON meeting_participants(session_id);
