-- The whole schema. No mail is kept here: only who may sign in, who may reach which mailbox, and what each agent did.

-- better-auth's tables for our plugins; `user` is theirs. scripts/auth-schema.ts writes the lines between the two marks
-- (bun run schema:auth); do not edit them.
-- better-auth: begin
create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null);

create table "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);

create table "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);

create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);

create table "jwks" ("id" text not null primary key, "publicKey" text not null, "privateKey" text not null, "createdAt" date not null, "expiresAt" date, "alg" text, "crv" text);

create table "oauthClient" ("id" text not null primary key, "clientId" text not null unique, "clientSecret" text, "clientDiscoveryId" text, "disabled" integer, "skipConsent" integer, "enableEndSession" integer, "subjectType" text, "scopes" text, "clientCredentialsScopes" text, "userId" text references "user" ("id") on delete cascade, "createdAt" date, "updatedAt" date, "name" text, "uri" text, "icon" text, "contacts" text, "tos" text, "policy" text, "softwareId" text, "softwareVersion" text, "softwareStatement" text, "redirectUris" text not null, "postLogoutRedirectUris" text, "backchannelLogoutUri" text, "backchannelLogoutSessionRequired" integer, "tokenEndpointAuthMethod" text, "applicationType" text, "jwks" text, "jwksUri" text, "grantTypes" text, "responseTypes" text, "requirePKCE" integer, "dpopBoundAccessTokens" integer, "referenceId" text, "metadata" text);

create table "oauthResource" ("id" text not null primary key, "identifier" text not null unique, "name" text not null, "accessTokenTtl" integer, "refreshTokenTtl" integer, "signingAlgorithm" text, "signingKeyId" text, "allowedScopes" text, "customClaims" text, "dpopBoundAccessTokensRequired" integer, "disabled" integer, "createdAt" date, "updatedAt" date, "policyVersion" integer, "metadata" text);

create table "oauthClientResource" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "resourceId" text not null references "oauthResource" ("identifier") on delete cascade, "metadata" text, "createdAt" date);

create table "oauthRefreshToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text not null references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "rotatedAt" date, "rotationReplayResponse" text, "rotationReplayExpiresAt" date, "authTime" date, "confirmation" text, "scopes" text not null);

create table "oauthAccessToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "refreshId" text references "oauthRefreshToken" ("id") on delete cascade, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "confirmation" text, "scopes" text not null);

create table "oauthConsent" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "resources" text, "requestedUserInfoClaims" text, "scopes" text not null, "createdAt" date not null, "updatedAt" date not null);

create table "oauthClientAssertion" ("id" text not null primary key, "expiresAt" date not null);

create index "session_userId_idx" on "session" ("userId");

create index "account_userId_idx" on "account" ("userId");

create index "verification_identifier_idx" on "verification" ("identifier");

create index "oauthClient_userId_idx" on "oauthClient" ("userId");

create index "oauthClientResource_clientId_idx" on "oauthClientResource" ("clientId");

create index "oauthClientResource_resourceId_idx" on "oauthClientResource" ("resourceId");

create index "oauthRefreshToken_clientId_idx" on "oauthRefreshToken" ("clientId");

create index "oauthRefreshToken_sessionId_idx" on "oauthRefreshToken" ("sessionId");

create index "oauthRefreshToken_userId_idx" on "oauthRefreshToken" ("userId");

create index "oauthRefreshToken_authorizationCodeId_idx" on "oauthRefreshToken" ("authorizationCodeId");

create index "oauthAccessToken_clientId_idx" on "oauthAccessToken" ("clientId");

create index "oauthAccessToken_sessionId_idx" on "oauthAccessToken" ("sessionId");

create index "oauthAccessToken_userId_idx" on "oauthAccessToken" ("userId");

create index "oauthAccessToken_authorizationCodeId_idx" on "oauthAccessToken" ("authorizationCodeId");

create index "oauthAccessToken_refreshId_idx" on "oauthAccessToken" ("refreshId");

create index "oauthConsent_clientId_idx" on "oauthConsent" ("clientId");

create index "oauthConsent_userId_idx" on "oauthConsent" ("userId");

create unique index "oauthClientResource_clientId_resourceId_uidx" on "oauthClientResource" ("clientId", "resourceId");
-- better-auth: end

-- Mailvalet's own tables.

-- A connected mailbox. The app password is AES-GCM ciphertext bound to the mailbox id (src/core/crypto.ts).
CREATE TABLE mailbox (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	address TEXT NOT NULL,
	name TEXT NOT NULL,
	-- JMAP: the session resource the person connected, and what it answered then: where calls go and the mail account.
	-- IMAP: session_url is the IMAP server (imaps://host, port 993); api_url, download_url and account_id are empty.
	session_url TEXT NOT NULL,
	api_url TEXT NOT NULL,
	download_url TEXT NOT NULL,
	account_id TEXT NOT NULL,
	username TEXT NOT NULL,
	secret_enc TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	-- 'reconnect': the server stopped taking the password.
	error TEXT,
	kind TEXT NOT NULL DEFAULT 'jmap' CHECK (kind IN ('jmap', 'imap')),
	-- IMAP only (src/imap/): the sending server, smtps://host:465, or smtp://host:587 with STARTTLS.
	smtp_url TEXT,
	UNIQUE (user_id, session_url, username)
);

-- What one agent (OAuth client or key agent) may do with one mailbox (src/grants/rules.ts).
CREATE TABLE "grant" (
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	client_id TEXT NOT NULL,
	mailbox_id TEXT NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
	level TEXT NOT NULL CHECK (level IN ('codes', 'read', 'draft', 'ask', 'full')),
	rules TEXT NOT NULL DEFAULT '{}',
	-- NULL: until the person takes it back.
	expires_at INTEGER,
	created_at INTEGER NOT NULL,
	-- A new random value at every change of the grant (src/grants/store.ts). A file link is sealed with the revision of the grant
	-- it was made under (src/mail/files.ts), so a grant that was changed, or taken back and given again, opens none of the links
	-- made before.
	revision TEXT,
	PRIMARY KEY (user_id, client_id, mailbox_id)
);

-- An agent made in the panel, signed in by a fixed key (its SHA-256) instead of OAuth.
CREATE TABLE agent_key (
	client_id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	key_hash TEXT NOT NULL UNIQUE,
	created_at INTEGER NOT NULL
);

-- The drafts an agent wrote through Mailvalet: send_mail sends only these, so a draft the person wrote is never sent by an agent.
CREATE TABLE draft (
	mailbox_id TEXT NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
	email_id TEXT NOT NULL,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	client_id TEXT NOT NULL,
	-- The mail it answers, when the agent could read that mail.
	reply_to TEXT,
	created_at INTEGER NOT NULL,
	PRIMARY KEY (mailbox_id, email_id)
);
-- Cleanup by age for everyone (src/guards/sweep.ts).
CREATE INDEX draft_created ON draft (created_at);

-- A send that waits for the person's yes (src/asks/). One per draft.
CREATE TABLE ask (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	client_id TEXT NOT NULL,
	mailbox_id TEXT NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
	email_id TEXT NOT NULL,
	-- waiting: for the person. running: they said yes and it is being sent.
	state TEXT NOT NULL CHECK (state IN ('waiting', 'running', 'sent', 'declined', 'failed')),
	reason TEXT,
	created_at INTEGER NOT NULL,
	decided_at INTEGER,
	expires_at INTEGER NOT NULL,
	-- An ask the agent itself took back (tasks/cancel, src/asks/tasks.ts): it ends as declined, and this says by whom.
	withdrawn_at INTEGER,
	UNIQUE (mailbox_id, email_id)
);
CREATE INDEX ask_of_user ON ask (user_id, state, created_at);

-- Every tool call: which agent, which mailbox, which tool, how it ended. Mail ids and counts only, never words of a mail.
CREATE TABLE activity (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	client_id TEXT NOT NULL,
	mailbox_id TEXT,
	tool TEXT NOT NULL,
	outcome TEXT NOT NULL CHECK (outcome IN ('done', 'refused', 'failed', 'asked')),
	note TEXT,
	detail TEXT,
	at INTEGER NOT NULL,
	ms INTEGER
);
CREATE INDEX activity_of_user ON activity (user_id, at DESC);
CREATE INDEX activity_sends ON activity (user_id, client_id, mailbox_id, tool, at);
-- Cleanup by age for everyone (src/guards/sweep.ts).
CREATE INDEX activity_at ON activity (at);

-- The person's own switches. paused_at: every agent's calls are refused until they resume.
CREATE TABLE setting (
	user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
	paused_at INTEGER
);

-- Tool calls a day, per person and for everyone (user_id ''), so the service cannot run past its free allowance
-- (src/guards/quota.ts).
CREATE TABLE usage_day (
	user_id TEXT NOT NULL,
	day TEXT NOT NULL,
	calls INTEGER NOT NULL,
	PRIMARY KEY (user_id, day)
);

-- A person's own daily call limit, set by the operator (ARCHITECTURE.md, Cost guard). `daily_calls` NULL: no limit, and the
-- limit for everyone does not stop them either. A person without a row has the deployment's DAILY_CALLS (src/guards/quota.ts).
CREATE TABLE call_limit (
	user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
	daily_calls INTEGER CHECK (daily_calls IS NULL OR daily_calls > 0)
);

-- Counted tries per hour, by what is tried and who tries it: sign-in codes asked for an address, mailbox connects by a person.
-- Stops a flood of codes to one inbox and password guessing through us (src/guards/attempts.ts).
CREATE TABLE attempt (
	key TEXT NOT NULL,
	hour INTEGER NOT NULL,
	n INTEGER NOT NULL,
	PRIMARY KEY (key, hour)
);

-- A webhook subscription to an event (src/events/hooks.ts): an agent's address that is told when mail comes into a mailbox it may
-- read. `record` is the whole subscription sealed with TOKEN_KEY: the address, what it asked to hear of, and the secret its posts
-- are signed with. The times are in milliseconds, as the MCP SDK keeps them.
CREATE TABLE hook (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	client_id TEXT NOT NULL,
	mailbox_id TEXT NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	record TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
);
CREATE INDEX hook_of_name ON hook (name);
CREATE INDEX hook_of_user ON hook (user_id);

-- Where the watcher last looked in a folder some webhook listens to (src/events/watch.ts): the mail server's own cursor.
CREATE TABLE watch (
	mailbox_id TEXT NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
	folder_id TEXT NOT NULL,
	cursor TEXT NOT NULL,
	PRIMARY KEY (mailbox_id, folder_id)
);

-- A webhook post that got no yes and goes again at `due_at`, in milliseconds (src/events/hooks.ts). Its body names ids only.
CREATE TABLE hook_retry (
	id TEXT PRIMARY KEY,
	due_at INTEGER NOT NULL,
	redelivery TEXT NOT NULL
);
CREATE INDEX hook_retry_due ON hook_retry (due_at);

-- A manager: an AI app that works on the person's panel over MCP (src/manage/), signed in by a key (its SHA-256) the person made
-- in the browser. It holds no grant and reads no mail. `may`: 'look' only reads; 'manage' also changes agents and their access.
CREATE TABLE manager (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	key_hash TEXT NOT NULL UNIQUE,
	may TEXT NOT NULL CHECK (may IN ('look', 'manage')),
	-- NULL: until the person removes it.
	expires_at INTEGER,
	created_at INTEGER NOT NULL,
	-- 1: it may also make an agent's key, a separate choice by the person in a recent browser session.
	agent_keys INTEGER NOT NULL DEFAULT 0 CHECK (agent_keys IN (0, 1))
);
CREATE INDEX manager_of_user ON manager (user_id);

-- One row for each send that took one of an agent's sends a day in a mailbox (src/mail/slots.ts). A send takes its row in one
-- statement that counts the rows of the last 24 hours, so two sends at once cannot both take the last one.
-- `held`: delivery is under way. `sent`: the mail left. `unsure`: the mail server did not say whether it left, so it still counts.
-- A send the mail server turned down gives its row back.
CREATE TABLE send_slot (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	client_id TEXT NOT NULL,
	mailbox_id TEXT NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
	email_id TEXT NOT NULL,
	state TEXT NOT NULL CHECK (state IN ('held', 'sent', 'unsure')),
	at INTEGER NOT NULL
);
CREATE INDEX send_slot_counted ON send_slot (user_id, client_id, mailbox_id, at);
