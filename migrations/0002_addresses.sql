-- Agent inboxes (src/gate/README.md): an address on a domain this copy takes mail for, whose mail the gate writes into a folder of
-- one of the person's own connected mailboxes (its landing mailbox). It is a row of `mailbox`, so grants, drafts, asks, send slots,
-- webhooks and the activity record name it as they name any mailbox. It holds no login: what opens its mail is the landing
-- mailbox's (`mailbox_seen.server_id`).
ALTER TABLE mailbox ADD COLUMN via_id TEXT REFERENCES mailbox(id) ON DELETE CASCADE;
-- The landing mailbox's folder the gate writes this address's mail into.
ALTER TABLE mailbox ADD COLUMN folder_id TEXT;
-- Who may write to it (src/gate/accept.ts): sender patterns, whether DMARC must pass, mails an hour.
ALTER TABLE mailbox ADD COLUMN accept TEXT NOT NULL DEFAULT '{}';

-- One agent inbox per address on the whole copy: mail for it reaches one person.
CREATE UNIQUE INDEX mailbox_inbox_address ON mailbox (address) WHERE via_id IS NOT NULL;
CREATE INDEX mailbox_via ON mailbox (via_id);

-- An agent inbox lands in a connected mailbox of the same person: never in another person's, never in another agent inbox.
CREATE TRIGGER mailbox_via_insert BEFORE INSERT ON mailbox WHEN NEW.via_id IS NOT NULL
	AND NOT EXISTS (SELECT 1 FROM mailbox l WHERE l.id = NEW.via_id AND l.user_id = NEW.user_id AND l.via_id IS NULL)
BEGIN
	SELECT RAISE(ABORT, 'an agent inbox lands in a connected mailbox of its own person');
END;
CREATE TRIGGER mailbox_via_update BEFORE UPDATE OF via_id, user_id ON mailbox WHEN NEW.via_id IS NOT NULL
	AND NOT EXISTS (SELECT 1 FROM mailbox l WHERE l.id = NEW.via_id AND l.user_id = NEW.user_id AND l.via_id IS NULL)
BEGIN
	SELECT RAISE(ABORT, 'an agent inbox lands in a connected mailbox of its own person');
END;
-- A mailbox that agent inboxes land in stays a connected mailbox.
CREATE TRIGGER mailbox_via_chain BEFORE UPDATE OF via_id ON mailbox WHEN NEW.via_id IS NOT NULL
	AND EXISTS (SELECT 1 FROM mailbox a WHERE a.via_id = NEW.id)
BEGIN
	SELECT RAISE(ABORT, 'agent inboxes do not chain');
END;

-- A mailbox as agents and the panel read it: its own row, with the login of the server its mail is on. For a connected mailbox
-- that is its own; for an agent inbox, its landing mailbox's. `server_id` is the row whose sealed password or tokens open it, and
-- the one a token refresh and a reconnect mark write to.
CREATE VIEW mailbox_seen AS
SELECT m.id, m.user_id, m.address, m.name, m.created_at, m.via_id, m.folder_id, m.accept,
	coalesce(l.id, m.id) AS server_id,
	coalesce(l.kind, m.kind) AS kind,
	coalesce(l.session_url, m.session_url) AS session_url,
	coalesce(l.api_url, m.api_url) AS api_url,
	coalesce(l.download_url, m.download_url) AS download_url,
	coalesce(l.account_id, m.account_id) AS account_id,
	coalesce(l.smtp_url, m.smtp_url) AS smtp_url,
	coalesce(l.username, m.username) AS username,
	coalesce(l.auth, m.auth) AS auth,
	coalesce(l.secret_enc, m.secret_enc) AS secret_enc,
	coalesce(l.auth_revision, m.auth_revision) AS auth_revision,
	coalesce(l.error, m.error) AS error
FROM mailbox m LEFT JOIN mailbox l ON l.id = m.via_id;

-- Deliveries the gate claimed (src/gate/receive.ts), so a mail Cloudflare hands over again, or twice at once, is written once.
-- `key` is an HMAC of the address id, the sender's own headers and the body's digest: no mail text, no address. `pending` while
-- the write runs or when its outcome is not known; `done` with the new mail's id. An inbox's claims of an hour are what it took
-- that hour (`perHour`). Kept two days.
CREATE TABLE gate_delivery (
	key TEXT PRIMARY KEY,
	mailbox_id TEXT NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
	state TEXT NOT NULL CHECK (state IN ('pending', 'done')),
	mail_id TEXT,
	at INTEGER NOT NULL
);
CREATE INDEX gate_delivery_at ON gate_delivery (at);
CREATE INDEX gate_delivery_hour ON gate_delivery (mailbox_id, at);
