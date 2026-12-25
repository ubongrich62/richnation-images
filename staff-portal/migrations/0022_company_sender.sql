-- Automatic posts in the General group show as from the company, not a person; and how many phones a Daily Word reached.
ALTER TABLE messages ADD COLUMN as_company INTEGER NOT NULL DEFAULT 0;
ALTER TABLE word_log ADD COLUMN pushed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE word_log ADD COLUMN push_note TEXT;
