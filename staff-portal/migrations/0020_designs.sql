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
UPDATE positions SET job_description = 'Designs the publicity for every RichNation brand: flyers, billboards, social media posts, YouTube thumbnails, banners, posters and book covers for RichNation Music, RichNation Mall, RichNation Academy, RichNation WBPT Podcast, RichNation Animation, RichNation Stories, UbongRich Foundation and the Founder’s books. Follows the RichNation brand colours (black, white and orange) and each brand’s style, meets every deadline, and uploads each finished design in the portal for Management to approve, making any changes Management ask for.'
  WHERE title = 'Graphic Designer';
