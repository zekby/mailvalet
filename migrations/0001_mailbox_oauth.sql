-- A mailbox connected by signing in at its provider (src/mailboxes/oauth/), beside one connected with an app password.

-- 'password': secret_enc seals the app password. 'google', 'microsoft': secret_enc seals one JSON bundle of the refresh token,
-- the access token and its end, replaced at each refresh (src/mailboxes/oauth/tokens.ts).
ALTER TABLE mailbox ADD COLUMN auth TEXT NOT NULL DEFAULT 'password' CHECK (auth IN ('password', 'google', 'microsoft'));

-- A new random value each time the person connects the mailbox, and only then: a refresh keeps it. A token refresh and the
-- reconnect mark write only while it is the one they started from, so a reconnect in between wins.
ALTER TABLE mailbox ADD COLUMN auth_revision TEXT NOT NULL DEFAULT '';

-- Whether another mailbox still holds a removed one's provider sign-in, before it is taken back (forgetSignIn in
-- src/mailboxes/oauth/tokens.ts).
CREATE INDEX mailbox_sign_in ON mailbox (auth, username COLLATE NOCASE);
