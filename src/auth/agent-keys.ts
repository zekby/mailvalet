// An agent the person makes in the panel, signed in by a fixed key instead of OAuth, for MCP clients that cannot open a sign-in page.
import { randomId, sha256 } from "../core/crypto.ts";
import type { AgentKind } from "../core/metrics.ts";

const KEY_PREFIX = "mvk_";
/** The client id of every key agent starts with this; an OAuth client's never does. */
const KEY_CLIENT_PREFIX = "key_";
export const NAME_MAX = 60;
export const KEY_AGENTS_MAX = 30;

export type KeyAgent = { clientId: string; key: string };
export type KeyCaller = { userId: string; clientId: string };

/**
 * A new agent named `name` with no mailbox yet, and its key, shown once. Its name is kept as a disabled OAuth client row, which no
 * OAuth flow serves. Null when the person already has KEY_AGENTS_MAX.
 */
export async function createKeyAgent(db: D1Database, userId: string, name: string, now: number): Promise<KeyAgent | null> {
	const clientId = `${KEY_CLIENT_PREFIX}${randomId(16)}`;
	const key = KEY_PREFIX + randomId();
	const at = new Date(now * 1000).toISOString();
	await db.batch([
		db
			.prepare(`INSERT INTO agent_key (client_id, user_id, key_hash, created_at) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT count(*) FROM agent_key WHERE user_id = ?2) < ?5`)
			.bind(clientId, userId, await sha256(key), now, KEY_AGENTS_MAX),
		db
			.prepare(`INSERT INTO oauthClient (id, "clientId", name, "userId", disabled, "redirectUris", "createdAt", "updatedAt") SELECT ?1, ?1, ?2, ?3, 1, '[]', ?4, ?4 WHERE EXISTS (SELECT 1 FROM agent_key WHERE client_id = ?1)`)
			.bind(clientId, name, userId, at),
	]);
	const kept = await db.prepare("SELECT 1 FROM agent_key WHERE client_id = ?1").bind(clientId).first();
	return kept ? { clientId, key } : null;
}

/** A new key for a key agent, shown once; the old key stops working at once. Null when it is not this person's key agent. */
export async function renewKey(db: D1Database, userId: string, clientId: string, managerAt: number | null = null): Promise<KeyAgent | null> {
	const key = KEY_PREFIX + randomId();
	// Keep the manager check inside the write in case a full grant was added during the request.
	const renewed = await db.prepare(`UPDATE agent_key SET key_hash = ?3 WHERE client_id = ?2 AND user_id = ?1
		AND (?4 IS NULL OR NOT EXISTS (SELECT 1 FROM "grant" WHERE user_id = ?1 AND client_id = ?2
			AND level = 'full' AND (expires_at IS NULL OR expires_at > ?4))) RETURNING client_id`)
		.bind(userId, clientId, await sha256(key), managerAt).first();
	return renewed ? { clientId, key } : null;
}

/** Renames a key agent; false when it is not this person's key agent. An OAuth agent keeps the name its app registered. */
export async function renameKeyAgent(db: D1Database, userId: string, clientId: string, name: string, now: number): Promise<boolean> {
	const renamed = await db
		.prepare(`UPDATE oauthClient SET name = ?3, "updatedAt" = ?4 WHERE "clientId" = ?2 AND EXISTS (SELECT 1 FROM agent_key WHERE client_id = ?2 AND user_id = ?1) RETURNING id`)
		.bind(userId, clientId, name, new Date(now * 1000).toISOString())
		.first();
	return renamed !== null;
}

/** The person and agent a key signs in as; null for any other text. */
export async function callerOfKey(db: D1Database, key: string): Promise<KeyCaller | null> {
	if (!key.startsWith(KEY_PREFIX)) return null;
	return db.prepare("SELECT user_id AS userId, client_id AS clientId FROM agent_key WHERE key_hash = ?1").bind(await sha256(key)).first<KeyCaller>();
}

/** Whether a bearer token is an agent key, so the MCP route checks it here and not as an OAuth token. */
export const isAgentKey = (token: string): boolean => token.startsWith(KEY_PREFIX);

/** Whether an agent signs in with a key or through OAuth, by its client id. */
export const agentKindOf = (clientId: string): AgentKind => (clientId.startsWith(KEY_CLIENT_PREFIX) ? "key" : "oauth");
