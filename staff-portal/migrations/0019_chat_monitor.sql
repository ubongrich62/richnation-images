-- Chat monitor: who deleted a message, and permanent deletion by Management. Plus the all-staff General group.
ALTER TABLE messages ADD COLUMN deleted_by INTEGER;
ALTER TABLE messages ADD COLUMN purged_at TEXT;
ALTER TABLE messages ADD COLUMN purged_by INTEGER;
INSERT INTO conversations (kind, name, admin_only_post) SELECT 'general', 'RichNation General', 0 WHERE NOT EXISTS (SELECT 1 FROM conversations WHERE kind = 'general');
INSERT OR IGNORE INTO conversation_members (conversation_id, staff_id)
  SELECT c.id, s.id FROM conversations c JOIN staff s ON s.status IN ('active','restricted','invited') WHERE c.kind = 'general';
