-- Transaction PIN, trusted devices, sign-in checks and the "can see Naira" permission.
ALTER TABLE staff ADD COLUMN pin_hash TEXT;
ALTER TABLE staff ADD COLUMN pin_fails INTEGER NOT NULL DEFAULT 0;
ALTER TABLE staff ADD COLUMN login_fails INTEGER NOT NULL DEFAULT 0;
ALTER TABLE staff ADD COLUMN step_up INTEGER NOT NULL DEFAULT 0;
ALTER TABLE staff ADD COLUMN step_up_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE staff ADD COLUMN known_devices TEXT NOT NULL DEFAULT '[]';
ALTER TABLE staff ADD COLUMN known_countries TEXT NOT NULL DEFAULT '[]';
ALTER TABLE staff ADD COLUMN can_see_naira INTEGER NOT NULL DEFAULT 0;
