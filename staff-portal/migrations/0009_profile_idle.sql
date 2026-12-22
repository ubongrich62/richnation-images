-- Required staff profile (answers kept as JSON so Management can add or remove fields) and 10-minute sign-out.
ALTER TABLE staff ADD COLUMN profile_data TEXT NOT NULL DEFAULT '{}';
ALTER TABLE staff ADD COLUMN profile_completed_at TEXT;
CREATE TABLE IF NOT EXISTS device_seen (
  staff_id INTEGER NOT NULL,
  device TEXT NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (staff_id, device)
);
