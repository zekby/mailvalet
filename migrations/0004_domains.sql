-- Domains for agent inboxes (src/domains/README.md): a domain a person brings and proves with a `_mailvalet` TXT record, or one of
-- the copy's own shared domains (INBOX_DOMAINS). An inbox is bound to the domain it was made on; delivery, agent calls and sends
-- read that binding each time. No mail text, subject or address of anyone else is kept here.

-- A person's own domain. Its three states move apart: who owns it (the TXT record), whether its mail reaches this copy (its MX),
-- and whether its inboxes may send. `provider` names how its mail comes and goes (src/domains/names.ts); `config_enc` is that
-- provider's settings sealed to the row's id with TOKEN_KEY. `revision` changes with every change of the row.
CREATE TABLE inbox_domain (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	ownership TEXT NOT NULL DEFAULT 'pending' CHECK (ownership IN ('pending', 'verified', 'lapsed')),
	receiving TEXT NOT NULL DEFAULT 'unchecked' CHECK (receiving IN ('unchecked', 'ready', 'failing')),
	sending TEXT NOT NULL DEFAULT 'off' CHECK (sending IN ('off', 'ready', 'suspended')),
	provider TEXT NOT NULL,
	config_enc TEXT,
	revision TEXT NOT NULL,
	verified_at INTEGER,
	failed_since INTEGER,
	checked_at INTEGER,
	created_at INTEGER NOT NULL
);
-- A domain is one person's at a time: whoever proved it first, until their record is gone (src/domains/check.ts).
CREATE UNIQUE INDEX inbox_domain_owned ON inbox_domain (name) WHERE ownership = 'verified';
CREATE UNIQUE INDEX inbox_domain_mine ON inbox_domain (user_id, name);

-- The TXT value that proves a domain: `mailvalet-verify=<token>` at `_mailvalet.<domain>`. It stays while the domain is held, so a
-- later claim by someone else can see whether it is still there. A pending claim ends at `expires_at`; asking again makes a new one.
CREATE TABLE domain_claim (
	domain_id TEXT PRIMARY KEY REFERENCES inbox_domain(id) ON DELETE CASCADE,
	token TEXT NOT NULL,
	expires_at INTEGER NOT NULL
);

-- Which domain an agent inbox was made on: a person's own (`domain_id`), or a shared one of INBOX_DOMAINS (`shared`, its name). An
-- inbox without a binding holds nothing. `paused_at`: the person stopped it; it takes no mail and sends none. `reserve_key`: of a
-- shared address, the HMAC that retires it when the inbox goes, by any path (the trigger below).
CREATE TABLE inbox_binding (
	mailbox_id TEXT PRIMARY KEY REFERENCES mailbox(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	domain_id TEXT REFERENCES inbox_domain(id) ON DELETE CASCADE,
	shared TEXT,
	reserve_key TEXT,
	paused_at INTEGER,
	CHECK ((domain_id IS NULL) <> (shared IS NULL)),
	CHECK (reserve_key IS NULL OR shared IS NOT NULL)
);
CREATE INDEX inbox_binding_domain ON inbox_binding (domain_id);
CREATE INDEX inbox_binding_shared ON inbox_binding (user_id, shared);

-- Shared addresses that were once an inbox: an HMAC of the address under TOKEN_KEY, never the address. No one takes one again, so
-- mail meant for an old inbox never reaches a new person. Kept for good.
CREATE TABLE inbox_reservation (
	key TEXT PRIMARY KEY,
	at INTEGER NOT NULL
);

-- Every way a shared inbox goes (removed, its landing mailbox removed, its person deleted) deletes its binding: that retires it.
CREATE TRIGGER inbox_binding_retire AFTER DELETE ON inbox_binding WHEN OLD.reserve_key IS NOT NULL
BEGIN
	INSERT OR IGNORE INTO inbox_reservation (key, at) VALUES (OLD.reserve_key, unixepoch());
END;

-- Shared-domain sends counted per person for 24 hours, kept apart from deletable inbox rows so deleting and re-making shared
-- inboxes cannot reset the daily cap (src/gate/carrier.ts). Swept after SLOT_KEEP_DAYS (src/guards/sweep.ts).
CREATE TABLE shared_send (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	at INTEGER NOT NULL
);
CREATE INDEX shared_send_user ON shared_send (user_id, at);

-- What was done with a domain and how it ended: each check of its DNS, by codes only (src/domains/check.ts). The person reads the
-- newest in the panel. Kept 30 days.
CREATE TABLE domain_operation (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	domain_id TEXT NOT NULL REFERENCES inbox_domain(id) ON DELETE CASCADE,
	kind TEXT NOT NULL,
	outcome TEXT NOT NULL,
	at INTEGER NOT NULL
);
CREATE INDEX domain_operation_of ON domain_operation (domain_id, at);
