-- RichNation Global Limited — Staff Portal database (Cloudflare D1)
-- Money is always stored in KOBO (whole numbers). ₦1 = 100 kobo.

CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id INTEGER REFERENCES departments(id),
  title TEXT NOT NULL,
  job_description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_positions_dept ON positions(department_id);

CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT UNIQUE,                       -- Firebase user id (set on first login)
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  staff_no TEXT UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff',    -- super_admin | admin | hr | finance | supervisor | staff
  status TEXT NOT NULL DEFAULT 'invited',-- invited | active | restricted | suspended | exited
  department_id INTEGER REFERENCES departments(id),
  position_id INTEGER REFERENCES positions(id),
  position_title TEXT NOT NULL DEFAULT '',
  job_description TEXT NOT NULL DEFAULT '',
  line_manager_id INTEGER REFERENCES staff(id),
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  next_of_kin TEXT NOT NULL DEFAULT '',
  date_joined TEXT,
  photo_file_id INTEGER,
  bank_name TEXT NOT NULL DEFAULT '',
  bank_code TEXT NOT NULL DEFAULT '',
  bank_account_no TEXT NOT NULL DEFAULT '',
  bank_account_name TEXT NOT NULL DEFAULT '',
  bank_change_pending TEXT,              -- JSON of a requested bank change, waiting for HR
  paystack_recipient TEXT,
  policy_version_accepted INTEGER NOT NULL DEFAULT 0,
  sessions_valid_after INTEGER NOT NULL DEFAULT 0, -- unix seconds; "sign out everywhere"
  last_login_at TEXT,
  totp_secret TEXT,                      -- encrypted authenticator key (management only)
  totp_last_step INTEGER NOT NULL DEFAULT 0,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  temp_password TEXT,                    -- encrypted; shown to HR only until the staff member changes it
  password_enc TEXT,                     -- encrypted copy of the current portal password (company policy; Super Admin / Management view, logged)
  password_updated_at TEXT,
  chat_prefs TEXT,                       -- JSON: the person's own chat colour, wallpaper and sounds
  last_seen_at TEXT,
  view_currency TEXT NOT NULL DEFAULT 'NGN',  -- currency the person chose to see their earnings in (pay is always in Naira)
  salary_amount REAL,                    -- monthly salary, in salary_currency (set by Management)
  salary_currency TEXT NOT NULL DEFAULT 'NGN',
  pay_type TEXT NOT NULL DEFAULT 'fixed',   -- fixed (salary) | performance (paid per approved report/task)
  can_pick_currency INTEGER NOT NULL DEFAULT 0, -- may choose their own currency even when Management set one for everyone
  currency_chosen INTEGER NOT NULL DEFAULT 0,   -- has answered the 'choose your currency' pop-up
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  pin_hash TEXT,
  pin_fails INTEGER NOT NULL DEFAULT 0,
  login_fails INTEGER NOT NULL DEFAULT 0,
  step_up INTEGER NOT NULL DEFAULT 0,
  step_up_reason TEXT NOT NULL DEFAULT '',
  known_devices TEXT NOT NULL DEFAULT '[]',
  known_countries TEXT NOT NULL DEFAULT '[]',
  access TEXT NOT NULL DEFAULT '[]',
  can_see_naira INTEGER NOT NULL DEFAULT 0,
  profile_data TEXT NOT NULL DEFAULT '{}',
  profile_completed_at TEXT,
  staff_sign_data TEXT,
  guarantor_due_at INTEGER,
  guarantor_locked_at TEXT,
  deleted_at TEXT,
  id_token TEXT,                         -- random key in the ID card's QR code
  advance_eligible INTEGER NOT NULL DEFAULT 0, -- Management lets this person take salary advances
  advance_limit_kobo INTEGER NOT NULL DEFAULT 0,
  loan_eligible INTEGER NOT NULL DEFAULT 0,  -- Management lets this person take staff loans (2 months or more)
  loan_limit_kobo INTEGER NOT NULL DEFAULT 0,
  loan_max_months INTEGER NOT NULL DEFAULT 2,
  loan_cap_kobo INTEGER NOT NULL DEFAULT 0,  -- the most the limit can grow to (0 = no ceiling)
  loan_on_time INTEGER NOT NULL DEFAULT 0,
  loan_late INTEGER NOT NULL DEFAULT 0,
  loan_late_streak INTEGER NOT NULL DEFAULT 0,
  loan_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_staff_dept ON staff(department_id);
CREATE INDEX IF NOT EXISTS idx_staff_status ON staff(status);

CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES staff(id),
  r2_key TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  purpose TEXT NOT NULL,                 -- report | chat | profile | document | leave | ticket | policy
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_files_owner ON files(owner_id);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  type TEXT NOT NULL,                    -- daily | weekly | monthly | yearly
  period TEXT NOT NULL,                  -- 2026-12-21 | 2026-W51 | 2026-12 | 2026
  title TEXT NOT NULL DEFAULT '',
  content_html TEXT NOT NULL DEFAULT '',
  attachments TEXT NOT NULL DEFAULT '[]',-- JSON array of file ids
  status TEXT NOT NULL DEFAULT 'draft',  -- draft | pending | approved | rejected | returned
  rating INTEGER,
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_by INTEGER REFERENCES staff(id),
  submitted_at TEXT,
  on_time INTEGER,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reports_staff ON reports(staff_id, created_at);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_reports_period ON reports(staff_id, type, period);

-- Append-only money ledger. Balance = SUM(amount_kobo). Rows are never edited or deleted.
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  amount_kobo INTEGER NOT NULL,          -- positive = money in, negative = money out
  kind TEXT NOT NULL,                    -- payment | withdrawal | withdrawal_reversal | adjustment | salary_release
  description TEXT NOT NULL DEFAULT '',
  ref_type TEXT,
  ref_id INTEGER,
  created_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  account TEXT NOT NULL DEFAULT 'wallet'  -- wallet (can be withdrawn) | salary (waits until Management release it)
);
CREATE INDEX IF NOT EXISTS idx_ledger_staff ON ledger(staff_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ledger_account ON ledger(staff_id, account);

-- Money management wants to pay a staff member. Lands in the wallet only after approval.
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  amount_kobo INTEGER NOT NULL,
  category TEXT NOT NULL,                -- salary | bonus | commission | allowance | refund | other
  period TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',-- pending | approved | rejected
  created_by INTEGER NOT NULL REFERENCES staff(id),
  approved_by INTEGER REFERENCES staff(id),
  approvals TEXT NOT NULL DEFAULT '[]', -- ids of everyone who approved (some payments need more than one)
  fx_currency TEXT,                      -- when entered in another currency: that currency, amount and the rate used
  fx_amount REAL,
  fx_rate REAL,
  source TEXT NOT NULL DEFAULT '',       -- e.g. report:12 or task:5 when paid for approved work
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status, created_at);
CREATE INDEX IF NOT EXISTS idx_payments_staff ON payments(staff_id, created_at);

CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  amount_kobo INTEGER NOT NULL,
  bank_snapshot TEXT NOT NULL,           -- JSON copy of bank details at request time
  status TEXT NOT NULL DEFAULT 'pending',-- pending | approved | processing | paid | rejected | failed
  approvals TEXT NOT NULL DEFAULT '[]',  -- JSON array of staff ids who approved
  method TEXT,                           -- manual | paystack
  paid_ref TEXT,
  note TEXT NOT NULL DEFAULT '',
  decided_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT,
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status, created_at);
CREATE INDEX IF NOT EXISTS idx_withdrawals_staff ON withdrawals(staff_id, created_at);
CREATE INDEX IF NOT EXISTS idx_withdrawals_ref ON withdrawals(paid_ref);

CREATE TABLE IF NOT EXISTS rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS strikes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  rule_id INTEGER REFERENCES rules(id),
  rule_text TEXT NOT NULL,
  details TEXT NOT NULL,
  evidence_file_id INTEGER,
  issued_by INTEGER NOT NULL REFERENCES staff(id),
  status TEXT NOT NULL DEFAULT 'active', -- active | appealed | cancelled | expired
  appeal_text TEXT,
  appeal_decision TEXT,
  appeal_decided_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_strikes_staff ON strikes(staff_id, status);
CREATE INDEX IF NOT EXISTS idx_strikes_expiry ON strikes(status, expires_at);

CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  status TEXT NOT NULL DEFAULT 'open',   -- open | closed
  outcome TEXT,                          -- reinstated | suspended | deduction | terminated | other
  notes TEXT NOT NULL DEFAULT '',
  decided_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_cases_status ON cases(status);

CREATE TABLE IF NOT EXISTS letters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  kind TEXT NOT NULL,                    -- query | warning | final_warning | suspension | commendation | other
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  issued_by INTEGER NOT NULL REFERENCES staff(id),
  response TEXT,
  acknowledged_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_letters_staff ON letters(staff_id, created_at);

CREATE TABLE IF NOT EXISTS leave_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  type TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  days INTEGER NOT NULL,
  reason TEXT NOT NULL,
  cover_staff_id INTEGER REFERENCES staff(id),
  file_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',-- pending | recommended | approved | rejected | cancelled
  supervisor_note TEXT NOT NULL DEFAULT '',
  decision_note TEXT NOT NULL DEFAULT '',
  decided_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_leave_staff ON leave_requests(staff_id, start_date);
CREATE INDEX IF NOT EXISTS idx_leave_status ON leave_requests(status, start_date);

CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  day TEXT NOT NULL,
  clock_in TEXT,
  clock_out TEXT,
  late INTEGER NOT NULL DEFAULT 0,
  clock_in_place TEXT,
  clock_in_lat REAL,
  clock_in_lng REAL,
  clock_in_accuracy REAL,
  clock_in_distance_m INTEGER,
  clock_in_at_office INTEGER,
  clock_in_loc_error TEXT,
  clock_in_note TEXT,
  clock_out_distance_m INTEGER,
  clock_out_accuracy REAL,
  clock_out_at_office INTEGER,
  clock_out_loc_error TEXT,
  clock_out_note TEXT,
  UNIQUE(staff_id, day)
);
CREATE INDEX IF NOT EXISTS idx_attendance_day ON attendance(day);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  assigned_to INTEGER NOT NULL REFERENCES staff(id),
  assigned_by INTEGER NOT NULL REFERENCES staff(id),
  due_date TEXT,
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'todo',   -- todo | in_progress | done | approved
  reward_kobo INTEGER,                   -- money paid into the wallet when the task is approved
  done_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assigned_to, status);

CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                    -- direct | group | company | general
  name TEXT NOT NULL DEFAULT '',
  direct_key TEXT UNIQUE,                -- "smallId:bigId" for direct chats
  department_id INTEGER,
  admin_only_post INTEGER NOT NULL DEFAULT 0,
  last_message_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  last_read_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (conversation_id, staff_id)
);
CREATE INDEX IF NOT EXISTS idx_members_staff ON conversation_members(staff_id);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  sender_id INTEGER NOT NULL REFERENCES staff(id),
  body TEXT NOT NULL DEFAULT '',
  file_id INTEGER,
  reply_to_id INTEGER,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_by INTEGER,
  purged_at TEXT,
  purged_by INTEGER,
  as_company INTEGER NOT NULL DEFAULT 0,
  edited_at TEXT,
  original_body TEXT,
  voice_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
CREATE TABLE IF NOT EXISTS message_files (
  message_id INTEGER NOT NULL REFERENCES messages(id),
  file_id INTEGER NOT NULL REFERENCES files(id),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (message_id, file_id)
);
CREATE INDEX IF NOT EXISTS idx_message_files_file ON message_files(file_id);

CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  department_id INTEGER,                 -- NULL = everyone
  created_by INTEGER NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_announcements_created ON announcements(created_at);

CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id INTEGER NOT NULL,
  staff_id INTEGER NOT NULL,
  read_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (announcement_id, staff_id)
);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  category TEXT NOT NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',   -- open | in_progress | resolved
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tickets_staff ON tickets(staff_id);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, updated_at);

CREATE TABLE IF NOT EXISTS ticket_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id),
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ticket_replies ON ticket_replies(ticket_id, id);

-- Anonymous: no staff id is stored, on purpose.
CREATE TABLE IF NOT EXISTS suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,              -- Suggestion | Complaint | Report wrongdoing | Other
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',  -- new | reviewed | actioned | declined
  created_at TEXT NOT NULL DEFAULT (date('now')), -- the day only, not the time, so it cannot be matched to a login
  signed_name TEXT,                    -- only when the writer chose to add their name
  reply TEXT NOT NULL DEFAULT '',
  shared INTEGER NOT NULL DEFAULT 0,   -- shown to all staff with Management's reply
  replied_by INTEGER REFERENCES staff(id),
  replied_at TEXT
);

CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  topic TEXT NOT NULL,                   -- company | management | process | portal
  rating INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS appraisals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  period TEXT NOT NULL,                  -- 2026-Q4
  self_review TEXT NOT NULL DEFAULT '',
  self_rating INTEGER,
  manager_review TEXT NOT NULL DEFAULT '',
  manager_rating INTEGER,
  reviewed_by INTEGER REFERENCES staff(id),
  status TEXT NOT NULL DEFAULT 'self',   -- self | submitted | completed
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(staff_id, period)
);

CREATE TABLE IF NOT EXISTS policies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version INTEGER NOT NULL UNIQUE,
  title TEXT NOT NULL,
  content_html TEXT NOT NULL,
  change_note TEXT NOT NULL DEFAULT '',
  published_by INTEGER REFERENCES staff(id),
  published_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS policy_acceptances (
  staff_id INTEGER NOT NULL,
  version INTEGER NOT NULL,
  accepted_at TEXT NOT NULL DEFAULT (datetime('now')),
  ip TEXT,
  PRIMARY KEY (staff_id, version)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_staff ON notifications(staff_id, is_read, id);

-- Tamper-proof record. The API has no way to edit or delete these rows.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT NOT NULL DEFAULT '',
  entity_id INTEGER,
  details TEXT NOT NULL DEFAULT '',
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_id, created_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage (
  staff_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (staff_id, day)
);

-- Belt and braces: block edits/deletes of money and audit rows at the database level.
CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger
BEGIN SELECT RAISE(ABORT, 'ledger rows cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger
BEGIN SELECT RAISE(ABORT, 'ledger rows cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit rows cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit rows cannot be deleted'); END;

-- Phones / computers that receive notifications (Web Push).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_status INTEGER,
  last_error TEXT,
  last_at TEXT,
  UNIQUE (endpoint, staff_id)        -- one phone can serve several accounts (e.g. Staff and Management apps)
);
CREATE INDEX IF NOT EXISTS idx_push_staff ON push_subscriptions(staff_id);

-- Messages and instructions from management to everyone, a department or chosen staff.
CREATE TABLE IF NOT EXISTS directives (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                    -- message | instruction
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL,                -- all | department | staff
  department_id INTEGER,
  due_date TEXT,
  delivery TEXT NOT NULL DEFAULT 'both', -- portal | email | both
  emailed INTEGER NOT NULL DEFAULT 0,    -- how many emails were accepted for sending
  created_by INTEGER NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  edited_at TEXT,
  original_title TEXT,
  original_body TEXT
);
CREATE TABLE IF NOT EXISTS directive_recipients (
  directive_id INTEGER NOT NULL REFERENCES directives(id),
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  read_at TEXT,
  done_at TEXT,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (directive_id, staff_id)
);
CREATE INDEX IF NOT EXISTS idx_directive_rcpt_staff ON directive_recipients(staff_id, read_at);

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

-- Parallel-market exchange rates entered by Management (Naira for 1 unit). Newest row per currency is the current rate.
CREATE TABLE IF NOT EXISTS fx_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  currency TEXT NOT NULL,
  naira_per_unit REAL NOT NULL,
  set_by INTEGER NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fx_rates ON fx_rates(currency, id);

CREATE TABLE IF NOT EXISTS device_seen (
  staff_id INTEGER NOT NULL,
  device TEXT NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (staff_id, device)
);

CREATE TABLE IF NOT EXISTS guarantors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  slot INTEGER NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  token_hash TEXT,
  token_expires INTEGER,
  status TEXT NOT NULL DEFAULT 'invited', -- invited, submitted, approved, rejected
  data TEXT NOT NULL DEFAULT '{}',
  fingerprint TEXT,
  note TEXT,
  submitted_at TEXT,
  decided_by INTEGER,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (staff_id, slot)
);
CREATE INDEX IF NOT EXISTS idx_guarantors_token ON guarantors(token_hash);
CREATE INDEX IF NOT EXISTS idx_guarantors_status ON guarantors(status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_id_token ON staff(id_token);
CREATE TABLE IF NOT EXISTS celebrations (
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  kind TEXT NOT NULL,                    -- birthday | anniversary
  year INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (staff_id, kind, year)
);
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
  repaid_at TEXT,
  late_months INTEGER NOT NULL DEFAULT 0,
  last_late_month TEXT,
  last_reminder TEXT
);
CREATE INDEX IF NOT EXISTS idx_loans_staff ON loans(staff_id, status);
CREATE INDEX IF NOT EXISTS idx_loans_status ON loans(status, created_at);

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
-- Phone fingerprint confirmation: a one-time challenge per check. The fingerprint itself never leaves the phone;
-- the phone only reports that its owner unlocked it with fingerprint or face lock.
CREATE TABLE IF NOT EXISTS fp_checks (
  challenge TEXT PRIMARY KEY,
  owner TEXT NOT NULL,                  -- g:<guarantor id> or s:<staff id>
  expires INTEGER NOT NULL,
  verified_at TEXT,
  data TEXT
);
CREATE INDEX IF NOT EXISTS idx_fp_checks_owner ON fp_checks(owner, verified_at);

-- Designs: graphic designers upload their work for Management to approve. Every version is kept.
CREATE TABLE IF NOT EXISTS designs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  brand TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',        -- pending | changes | approved | rejected
  version INTEGER NOT NULL DEFAULT 1,
  file_id INTEGER REFERENCES files(id),           -- the latest version's file
  reviewed_by INTEGER REFERENCES staff(id),
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_designs_status ON designs(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_designs_staff ON designs(staff_id, updated_at);
CREATE TABLE IF NOT EXISTS design_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  design_id INTEGER NOT NULL REFERENCES designs(id),
  version INTEGER NOT NULL,
  file_id INTEGER NOT NULL REFERENCES files(id),
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_by INTEGER REFERENCES staff(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (design_id, version)
);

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
  pushed INTEGER NOT NULL DEFAULT 0,
  push_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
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
CREATE TABLE IF NOT EXISTS investors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  amount_kobo INTEGER NOT NULL DEFAULT 0,
  percentage REAL NOT NULL DEFAULT 0,
  joined_on TEXT,
  notes TEXT NOT NULL DEFAULT '',
  agreement_file_id INTEGER REFERENCES files(id),
  created_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '',
  service TEXT NOT NULL DEFAULT '',
  start_date TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT NOT NULL DEFAULT '',
  channel_name TEXT NOT NULL DEFAULT '',
  channel_url TEXT NOT NULL DEFAULT '',
  fee_kobo INTEGER NOT NULL DEFAULT 0,
  paid_kobo INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS client_files (
  client_id INTEGER NOT NULL REFERENCES clients(id),
  file_id INTEGER NOT NULL REFERENCES files(id),
  PRIMARY KEY (client_id, file_id)
);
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

-- Airtime and data bought by staff from their Wallet, through VTpass.
CREATE TABLE IF NOT EXISTS airtime (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  kind TEXT NOT NULL,                 -- airtime | data
  network TEXT NOT NULL,              -- mtn | airtel | glo | 9mobile
  phone TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL,
  plan_code TEXT,
  plan_name TEXT,
  request_id TEXT NOT NULL UNIQUE,    -- the reference VTpass knows it by
  status TEXT NOT NULL DEFAULT 'sending', -- sending | delivered | pending | refunded
  provider_ref TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_airtime_staff ON airtime(staff_id, created_at);
CREATE INDEX IF NOT EXISTS idx_airtime_status ON airtime(status);
