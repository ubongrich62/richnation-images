-- Clients: the YouTube channel the company manages for them, what they agreed to pay and what they have paid.
ALTER TABLE clients ADD COLUMN channel_name TEXT NOT NULL DEFAULT '';
ALTER TABLE clients ADD COLUMN channel_url TEXT NOT NULL DEFAULT '';
ALTER TABLE clients ADD COLUMN fee_kobo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clients ADD COLUMN paid_kobo INTEGER NOT NULL DEFAULT 0;
