-- Digital staff ID cards: the QR code on the card holds this random key. A new key makes old cards invalid.
ALTER TABLE staff ADD COLUMN id_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_id_token ON staff(id_token);
-- Birthday and work-anniversary greetings already sent (one per person, kind and year).
CREATE TABLE IF NOT EXISTS celebrations (
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  kind TEXT NOT NULL,                    -- birthday | anniversary
  year INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (staff_id, kind, year)
);
