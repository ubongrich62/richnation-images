-- Step 4 (December 2026): the owner chooses who approves money, and how many approvals each payment needs.
-- Run once on a database created before this step (new installs already have these).
ALTER TABLE payments ADD COLUMN approvals TEXT NOT NULL DEFAULT '[]';
