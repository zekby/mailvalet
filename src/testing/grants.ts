// Rows for tests of grants and sign-ins: an OAuth agent the person let in, their mailboxes, and grants that may run out.
import type { Shim } from "./d1.ts";

/** An OAuth agent that `userId` consented to, with a refresh token. */
export function addSignedIn(db: Shim, userId: string, clientId: string): void {
	db.sqlite.prepare(`INSERT INTO "oauthClient" (id, "clientId", "redirectUris") VALUES (?1, ?1, '[]')`).run(clientId);
	db.sqlite.prepare(`INSERT INTO "oauthConsent" (id, "clientId", "userId", scopes, "createdAt", "updatedAt") VALUES (?1 || ?2, ?1, ?2, '', 0, 0)`).run(clientId, userId);
	db.sqlite.prepare(`INSERT INTO "oauthRefreshToken" (id, token, "clientId", "userId", "expiresAt", "createdAt", scopes) VALUES (?1 || ?2, ?1 || ?2, ?1, ?2, 0, 0, '')`).run(clientId, userId);
}

export function addMailbox(db: Shim, userId: string, id: string): void {
	db.sqlite
		.prepare("INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at) VALUES (?1, ?2, ?1 || '@example.com', '', 'https://' || ?1 || '.example.com', '', '', '', ?2, '', 0)")
		.run(id, userId);
}

/** `expiresAt` null: until the person takes it away. */
export function addGrant(db: Shim, userId: string, clientId: string, mailboxId: string, expiresAt: number | null): void {
	db.sqlite.prepare(`INSERT INTO "grant" (user_id, client_id, mailbox_id, level, rules, expires_at, created_at) VALUES (?, ?, ?, 'ask', '{}', ?, 0)`).run(userId, clientId, mailboxId, expiresAt);
}

/** Whether the agent still holds a consent and a refresh token of `userId`. */
export const signedIn = (db: Shim, userId: string, clientId: string): boolean =>
	["oauthConsent", "oauthRefreshToken"].every((table) => db.sqlite.prepare(`SELECT 1 FROM "${table}" WHERE "userId" = ? AND "clientId" = ?`).get(userId, clientId) !== undefined);
