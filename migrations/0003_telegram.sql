-- Telegram (src/telegram/README.md). No message text is kept: ids, switches and times only.

-- The person's chat: one per person, one person per chat. `asks`: sends waiting are told there. `approve`: a yes may be said
-- there after the draft was shown. `alerts`: security alerts are told there.
CREATE TABLE telegram_chat (
	user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
	chat_id INTEGER NOT NULL UNIQUE,
	asks INTEGER NOT NULL DEFAULT 1,
	approve INTEGER NOT NULL DEFAULT 0,
	alerts INTEGER NOT NULL DEFAULT 1,
	linked_at INTEGER NOT NULL
);

-- One-use links made in Settings: the SHA-256 of the token only.
CREATE TABLE telegram_link (
	token_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	expires_at INTEGER NOT NULL
);
CREATE INDEX telegram_link_user ON telegram_link (user_id);

-- The chat message that tells a waiting send, so it follows the send's answer. Not tied to `ask`: an ask taken back still has its
-- message edited down. `shown_at`: when its draft was shown in the chat.
CREATE TABLE telegram_message (
	ask_id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	chat_id INTEGER NOT NULL,
	message_id INTEGER NOT NULL,
	shown_at INTEGER
);
CREATE INDEX telegram_message_user ON telegram_message (user_id);
