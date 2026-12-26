-- Stage 4: leaving the company (exit checklist and final pay), shift rota and swaps, company items register,
-- staff of the month, anonymous suggestion box and staff surveys.

-- One exit per person. The checklist is worked out live; only the hand-ticked items are stored here.
CREATE TABLE IF NOT EXISTS exits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL UNIQUE REFERENCES staff(id),
  last_day TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'resigned',   -- resigned | contract_end | dismissed | retired | other
  note TEXT NOT NULL DEFAULT '',
  manual TEXT NOT NULL DEFAULT '{}',         -- hand-ticked checks, e.g. {"handover": "2026-12-23 10:00"}
  status TEXT NOT NULL DEFAULT 'open',       -- open | completed | cancelled
  final_pay_kobo INTEGER,                    -- the last payout sent to their bank
  written_off_kobo INTEGER NOT NULL DEFAULT 0, -- loan balance Management chose not to collect
  ref TEXT,                                  -- clearance letter reference
  started_by INTEGER REFERENCES staff(id),
  completed_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

-- Shift types (Morning, Evening, ...) and who works which shift on which day.
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,   -- HH:MM (Lagos)
  end_time TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#FD5A02',
  archived INTEGER NOT NULL DEFAULT 0
);
INSERT INTO shifts (name, start_time, end_time, color)
  SELECT 'Morning', '08:00', '16:00', '#FD5A02' WHERE NOT EXISTS (SELECT 1 FROM shifts);
INSERT INTO shifts (name, start_time, end_time, color)
  SELECT 'Evening', '14:00', '22:00', '#7C5CFF' WHERE (SELECT COUNT(*) FROM shifts) = 1;

CREATE TABLE IF NOT EXISTS rota (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  day TEXT NOT NULL,          -- YYYY-MM-DD (Lagos)
  shift_id INTEGER NOT NULL REFERENCES shifts(id),
  note TEXT NOT NULL DEFAULT '',
  set_by INTEGER REFERENCES staff(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (staff_id, day)
);
CREATE INDEX IF NOT EXISTS idx_rota_day ON rota(day);

-- A swap: the asker gives their shift and takes a colleague's. The colleague agrees, then a manager approves.
CREATE TABLE IF NOT EXISTS shift_swaps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_rota_id INTEGER NOT NULL REFERENCES rota(id),
  to_rota_id INTEGER NOT NULL REFERENCES rota(id),
  from_staff_id INTEGER NOT NULL REFERENCES staff(id),
  to_staff_id INTEGER NOT NULL REFERENCES staff(id),
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'colleague',  -- colleague (waiting for the colleague) | manager | approved | declined | cancelled
  decided_by INTEGER REFERENCES staff(id),
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_swaps_status ON shift_swaps(status);

-- Company items given to staff (laptops, phones, uniforms, keys, ...).
CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other',  -- laptop | phone | tablet | uniform | key | vehicle | tool | other
  tag TEXT NOT NULL DEFAULT '',        -- serial number or company tag
  value_kobo INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'available', -- available | assigned | lost | retired
  assigned_to INTEGER REFERENCES staff(id),
  assigned_at TEXT,
  confirmed_at TEXT,                   -- when the staff member confirmed they received it
  notes TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_assets_holder ON assets(assigned_to, status);
CREATE TABLE IF NOT EXISTS asset_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id INTEGER NOT NULL REFERENCES assets(id),
  staff_id INTEGER REFERENCES staff(id),
  action TEXT NOT NULL,                -- added | assigned | confirmed | returned | lost | retired | restored
  note TEXT NOT NULL DEFAULT '',
  by_id INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_asset_events ON asset_events(asset_id, id);

-- Staff of the month: one per month.
CREATE TABLE IF NOT EXISTS staff_awards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month TEXT NOT NULL UNIQUE,          -- YYYY-MM the award is for
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  citation TEXT NOT NULL,
  score INTEGER,
  bonus_kobo INTEGER NOT NULL DEFAULT 0,
  payment_id INTEGER REFERENCES payments(id),
  chosen_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The suggestion box already exists: it gains an optional name, a reply from Management, and sharing with staff.
ALTER TABLE suggestions ADD COLUMN signed_name TEXT;
ALTER TABLE suggestions ADD COLUMN reply TEXT NOT NULL DEFAULT '';
ALTER TABLE suggestions ADD COLUMN shared INTEGER NOT NULL DEFAULT 0;
ALTER TABLE suggestions ADD COLUMN replied_by INTEGER REFERENCES staff(id);
ALTER TABLE suggestions ADD COLUMN replied_at TEXT;
-- Daily counts per person, kept apart from the suggestions themselves, to stop spam without revealing who wrote what.
CREATE TABLE IF NOT EXISTS suggestion_limits (
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (staff_id, day)
);

CREATE TABLE IF NOT EXISTS surveys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  intro TEXT NOT NULL DEFAULT '',
  questions TEXT NOT NULL,             -- JSON: [{ id, type: rating|choice|text, text, options? }]
  anonymous INTEGER NOT NULL DEFAULT 1,
  department_id INTEGER REFERENCES departments(id), -- NULL = everyone
  status TEXT NOT NULL DEFAULT 'open', -- open | closed
  closes_on TEXT,
  created_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE TABLE IF NOT EXISTS survey_responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  survey_id INTEGER NOT NULL REFERENCES surveys(id),
  staff_id INTEGER REFERENCES staff(id), -- NULL for anonymous surveys
  answers TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_survey_responses ON survey_responses(survey_id);
-- Who has answered (so nobody answers twice), kept apart from the answers.
CREATE TABLE IF NOT EXISTS survey_done (
  survey_id INTEGER NOT NULL REFERENCES surveys(id),
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  PRIMARY KEY (survey_id, staff_id)
) WITHOUT ROWID;
