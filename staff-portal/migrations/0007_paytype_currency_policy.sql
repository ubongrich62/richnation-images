-- December 2026: pay type (fixed salary or performance-based), currency rules, money for approved tasks.
-- Run once on a database created before this step (new installs already have these).
ALTER TABLE staff ADD COLUMN pay_type TEXT NOT NULL DEFAULT 'fixed';
ALTER TABLE staff ADD COLUMN can_pick_currency INTEGER NOT NULL DEFAULT 0;
ALTER TABLE staff ADD COLUMN currency_chosen INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN reward_kobo INTEGER;
ALTER TABLE payments ADD COLUMN source TEXT NOT NULL DEFAULT '';
