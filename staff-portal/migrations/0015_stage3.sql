-- Stage 3: salary advances and loans, expense claims, training documents, KPI targets.
CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  kind TEXT NOT NULL DEFAULT 'advance',   -- advance (paid back next month) | loan (paid back over several months)
  amount_kobo INTEGER NOT NULL,
  months INTEGER NOT NULL DEFAULT 1,
  monthly_kobo INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', -- pending | active | repaid | rejected | cancelled
  first_month TEXT,                       -- first month a repayment is taken (YYYY-MM, Lagos)
  decided_by INTEGER REFERENCES staff(id),
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT,
  repaid_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_loans_staff ON loans(staff_id, status);
CREATE INDEX IF NOT EXISTS idx_loans_status ON loans(status, created_at);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  spent_on TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  receipt_file_id INTEGER REFERENCES files(id),
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | cancelled
  decided_by INTEGER REFERENCES staff(id),
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_expenses_staff ON expenses(staff_id, created_at);
CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status, created_at);

CREATE TABLE IF NOT EXISTS trainings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  content_html TEXT NOT NULL DEFAULT '',
  file_id INTEGER REFERENCES files(id),
  required INTEGER NOT NULL DEFAULT 1,
  department_id INTEGER REFERENCES departments(id), -- NULL = everyone
  archived INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS training_reads (
  training_id INTEGER NOT NULL REFERENCES trainings(id),
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  read_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (training_id, staff_id)
);

CREATE TABLE IF NOT EXISTS kpis (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  month TEXT NOT NULL,                    -- YYYY-MM
  title TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  target REAL NOT NULL,
  actual REAL,
  staff_note TEXT NOT NULL DEFAULT '',
  weight INTEGER NOT NULL DEFAULT 1,
  reward_kobo INTEGER NOT NULL DEFAULT 0, -- performance pay at 100% of the target (paid in proportion)
  status TEXT NOT NULL DEFAULT 'open',    -- open | closed
  payment_id INTEGER REFERENCES payments(id),
  created_by INTEGER REFERENCES staff(id),
  closed_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_kpis_staff ON kpis(staff_id, month);
CREATE INDEX IF NOT EXISTS idx_kpis_month ON kpis(month, status);
