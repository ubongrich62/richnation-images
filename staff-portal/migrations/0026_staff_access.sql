-- Extra access the owner or an admin gives one person (for example the Accountant): payments, approve money,
-- accounts, tasks, reports, investors. Stored as a JSON list. People with any access can also use the Management app.
ALTER TABLE staff ADD COLUMN access TEXT NOT NULL DEFAULT '[]';
