-- Outreach limits (src/grants/outreach.ts): what a mailbox holds every agent that sends from it to, when they write to people who
-- did not write first. No address is kept: only MACs of it, and only while a limit needs them.

-- The mailbox's limits, as the person set them in the panel. An empty object: none.
ALTER TABLE mailbox ADD COLUMN outreach TEXT NOT NULL DEFAULT '{}';

-- One row for each person a send reached as outreach, taken in the same batch as the send's slot (src/mail/slots.ts), so two agents
-- at once cannot both take the last one. `address_key`, `domain_key`: HMACs under TOKEN_KEY of the mailbox id with the address, and
-- with its domain (src/mail/outreach.ts), so no key tells an address and the same person has another key in another mailbox.
-- `domain_key` NULL: the address is at a public mail provider, whose people share no company. A send the mail server turned down
-- gives its rows back with its slot. Swept after OUTREACH_KEEP_DAYS (src/guards/sweep.ts).
CREATE TABLE outreach (
	slot_id TEXT NOT NULL,
	mailbox_id TEXT NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
	client_id TEXT NOT NULL,
	address_key TEXT NOT NULL,
	domain_key TEXT,
	at INTEGER NOT NULL,
	PRIMARY KEY (slot_id, address_key)
);
CREATE INDEX outreach_counted ON outreach (mailbox_id, at);
CREATE INDEX outreach_address ON outreach (mailbox_id, address_key, at);
CREATE INDEX outreach_domain ON outreach (mailbox_id, domain_key, at);
-- Cleanup by age for everyone (src/guards/sweep.ts).
CREATE INDEX outreach_at ON outreach (at);
