-- Panel controls: the person's notice switches and signed webhook (src/notifications/), and editing a waiting send's draft
-- (src/asks/edit.ts). Ids, switches and times only: no mail text, subject or address.

-- How the person hears of a send waiting, a mailbox to connect again and a domain that lapsed. A mail switch is on until turned
-- off; a person without a row hears by mail as before. `hook_enc`: their HTTPS webhook's address and its signing secret, sealed
-- together with TOKEN_KEY to `notify:` and the person's id; `hook_at`: when it was set.
CREATE TABLE notify_setting (
	user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
	mail_asks INTEGER NOT NULL DEFAULT 1 CHECK (mail_asks IN (0, 1)),
	mail_reconnect INTEGER NOT NULL DEFAULT 1 CHECK (mail_reconnect IN (0, 1)),
	mail_domains INTEGER NOT NULL DEFAULT 1 CHECK (mail_domains IN (0, 1)),
	hook_enc TEXT,
	hook_at INTEGER
);

-- A waiting send's draft the person changes in the panel. `revision` grows with each change, so an edit made from an older view
-- is refused. `edit_lock` and `edit_until` hold the send for one edit at a time; a yes waits until the edit ends or its hold runs
-- out. `first_email_id`: the draft id the agent asked with, so send_mail still finds its send after the draft was replaced.
ALTER TABLE ask ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ask ADD COLUMN edit_lock TEXT;
ALTER TABLE ask ADD COLUMN edit_until INTEGER;
ALTER TABLE ask ADD COLUMN first_email_id TEXT;
