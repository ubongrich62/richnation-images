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
