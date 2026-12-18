// A manager: an AI app that works on the person's panel over MCP, not on their mail (README.md beside this file). The person
// makes it in the browser, and it signs in at /mcp/manage with a key kept as a SHA-256 hash (`manager` in migrations/0000_init.sql).
import { randomId, sha256 } from "../core/crypto.ts";

const KEY_PREFIX = "mvm_";
export const MANAGERS_MAX = 5;

/** `look`: it only reads. `manage`: it also changes agents and their access, inside the limits of README.md. */
export const MAYS = ["look", "manage"] as const;
export type May = (typeof MAYS)[number];

/** Who a manager's key signs in as. */
export type Manager = { id: string; userId: string; may: May; agentKeys?: boolean };
export type NewManager = { id: string; key: string };
export type ManagerRow = { id: string; name: string; may: May; agentKeys: boolean; expiresAt: number | null; createdAt: number; lastCallAt: number | null };

/** A new manager and its key, shown once. Null when the person already has MANAGERS_MAX. */
export async function createManager(db: D1Database, userId: string, made: { name: string; may: May; agentKeys?: boolean; expiresAt: number | null }, now: number): Promise<NewManager | null> {
	const id = `mgr_${randomId(16)}`;
	const key = KEY_PREFIX + randomId();
	const kept = await db
		.prepare(`INSERT INTO manager (id, user_id, name, key_hash, may, expires_at, created_at, agent_keys) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?9 WHERE (SELECT count(*) FROM manager WHERE user_id = ?2) < ?8 RETURNING id`)
		.bind(id, userId, made.name, await sha256(key), made.may, made.expiresAt, now, MANAGERS_MAX, made.may === "manage" && made.agentKeys ? 1 : 0)
		.first();
	return kept ? { id, key } : null;
}

/** Its key stops working at once. False when it is not this person's manager. */
export async function removeManager(db: D1Database, userId: string, id: string): Promise<boolean> {
	return (await db.prepare("DELETE FROM manager WHERE id = ?1 AND user_id = ?2 RETURNING id").bind(id, userId).first()) !== null;
}

/** The person's managers, by name, each with its newest call in the activity record. */
export async function managersOf(db: D1Database, userId: string): Promise<ManagerRow[]> {
	const { results } = await db
		.prepare(
			`SELECT m.id, m.name, m.may, m.agent_keys AS agentKeys, m.expires_at AS expiresAt, m.created_at AS createdAt, (SELECT max(at) FROM activity WHERE user_id = ?1 AND client_id = m.id) AS lastCallAt
			 FROM manager m WHERE m.user_id = ?1 ORDER BY m.name COLLATE NOCASE, m.id`,
		)
		.bind(userId)
		.all<Omit<ManagerRow, "agentKeys"> & { agentKeys: number }>();
	return results.map((row) => ({ ...row, agentKeys: row.agentKeys === 1 }));
}

/** Whether a bearer token is a manager's key: the agents' endpoint refuses it without looking further (src/mcp/route.ts). */
export const isManagerKey = (token: string): boolean => token.startsWith(KEY_PREFIX);

/** The manager a key signs in as; null for any other text, and for a key past its end time. */
export async function managerOfKey(db: D1Database, key: string, now: number): Promise<Manager | null> {
	if (!key.startsWith(KEY_PREFIX)) return null;
	const row = await db
		.prepare("SELECT id, user_id AS userId, may, agent_keys AS agentKeys FROM manager WHERE key_hash = ?1 AND (expires_at IS NULL OR expires_at > ?2)")
		.bind(await sha256(key), now)
		.first<Omit<Manager, "agentKeys"> & { agentKeys: number }>();
	return row ? { ...row, agentKeys: row.may === "manage" && row.agentKeys === 1 } : null;
}
