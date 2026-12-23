-- Guarantor forms are due within 24 hours; after that the staff account is paused until Management reactivates it.
ALTER TABLE staff ADD COLUMN guarantor_due_at INTEGER;      -- unix seconds; NULL = no deadline running
ALTER TABLE staff ADD COLUMN guarantor_locked_at TEXT;      -- when the account was paused for missing guarantors
-- Deleted staff: personal data is removed; the row stays only so money records still add up.
ALTER TABLE staff ADD COLUMN deleted_at TEXT;
