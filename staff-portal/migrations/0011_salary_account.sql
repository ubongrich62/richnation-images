-- Each staff member has two accounts: the Salary account (approved salary waits here until Management
-- release it) and the Wallet (what can be withdrawn). Existing money stays in the Wallet.
ALTER TABLE ledger ADD COLUMN account TEXT NOT NULL DEFAULT 'wallet';
CREATE INDEX IF NOT EXISTS idx_ledger_account ON ledger(staff_id, account);
