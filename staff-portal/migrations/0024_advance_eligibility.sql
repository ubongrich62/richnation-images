-- Salary advances and staff loans are opened separately, person by person.
ALTER TABLE staff ADD COLUMN advance_eligible INTEGER NOT NULL DEFAULT 0;
ALTER TABLE staff ADD COLUMN advance_limit_kobo INTEGER NOT NULL DEFAULT 0;
-- Anyone already allowed to borrow keeps it: their limit becomes their salary advance limit,
-- and "1 month" (advances only) is no longer a loan.
UPDATE staff SET advance_eligible = 1, advance_limit_kobo = loan_limit_kobo WHERE loan_eligible = 1;
UPDATE staff SET loan_eligible = 0, loan_max_months = 2 WHERE loan_max_months < 2;
