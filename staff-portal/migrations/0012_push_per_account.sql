-- One phone can get notifications for every account signed in on it (for example the Staff app and the
-- Management app on the same phone). Before, the phone belonged only to whoever signed in last.
CREATE TABLE push_subscriptions_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (endpoint, staff_id)
);
INSERT INTO push_subscriptions_new (id, staff_id, endpoint, p256dh, auth, device, created_at)
  SELECT id, staff_id, endpoint, p256dh, auth, device, created_at FROM push_subscriptions;
DROP TABLE push_subscriptions;
ALTER TABLE push_subscriptions_new RENAME TO push_subscriptions;
CREATE INDEX IF NOT EXISTS idx_push_staff ON push_subscriptions(staff_id);
