-- Voice notes in chat: the length of a voice message in milliseconds (NULL for other messages).
ALTER TABLE messages ADD COLUMN voice_ms INTEGER;
