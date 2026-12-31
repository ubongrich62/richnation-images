-- Several files in one chat message (the first stays in messages.file_id), and editing sent messages.
CREATE TABLE IF NOT EXISTS message_files (
  message_id INTEGER NOT NULL REFERENCES messages(id),
  file_id INTEGER NOT NULL REFERENCES files(id),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (message_id, file_id)
);
CREATE INDEX IF NOT EXISTS idx_message_files_file ON message_files(file_id);
ALTER TABLE messages ADD COLUMN edited_at TEXT;
ALTER TABLE messages ADD COLUMN original_body TEXT;
ALTER TABLE directives ADD COLUMN edited_at TEXT;
ALTER TABLE directives ADD COLUMN original_title TEXT;
ALTER TABLE directives ADD COLUMN original_body TEXT;
