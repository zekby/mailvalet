// The person's own switches: pause every agent, and delete everything of theirs.
import type { Env } from "../core/env.ts";
import { type ProviderHeld, releaseProvider } from "../domains/setup.ts";
import { forgetSignIn } from "../mailboxes/oauth/tokens.ts";
import type { Removed } from "../mailboxes/store.ts";

export async function isPaused(db: D1Database, userId: string): Promise<boolean> {
	return typeof (await db.prepare("SELECT paused_at FROM setting WHERE user_id = ?1").bind(userId).first<number | null>("paused_at")) === "number";
}

/** While paused, every agent's call is refused (src/mcp/call.ts). Grants stay as they are. */
export async function setPaused(db: D1Database, userId: string, paused: boolean, now: number): Promise<void> {
	await db
		.prepare("INSERT INTO setting (user_id, paused_at) VALUES (?1, ?2) ON CONFLICT (user_id) DO UPDATE SET paused_at = excluded.paused_at")
		.bind(userId, paused ? now : null)
		.run();
}

/** Pauses every agent and ends every browser session of the person, at once: what /lock does from their phone (src/telegram/). */
export async function lockAccount(db: D1Database, userId: string, now: number): Promise<void> {
	await db.batch([
		db.prepare("INSERT INTO setting (user_id, paused_at) VALUES (?1, ?2) ON CONFLICT (user_id) DO UPDATE SET paused_at = coalesce(setting.paused_at, excluded.paused_at)").bind(userId, now),
		db.prepare(`DELETE FROM "session" WHERE "userId" = ?1`).bind(userId),
	]);
}

/** The providers whose account signs the person in, besides a code to their address. */
export async function linkedProviders(db: D1Database, userId: string): Promise<string[]> {
	const { results } = await db.prepare(`SELECT DISTINCT "providerId" AS provider FROM account WHERE "userId" = ?1`).bind(userId).all<{ provider: string }>();
	return results.map((row) => row.provider);
}

/** Concurrent removals must leave a way back in. */
export async function unlinkProvider(db: D1Database, userId: string, provider: string, emailEnabled: boolean, enabled: readonly string[]): Promise<boolean> {
	const { meta } = await db.prepare(`DELETE FROM account WHERE "userId" = ?1 AND "providerId" = ?2
		AND (?3 = 1 OR EXISTS (SELECT 1 FROM account WHERE "userId" = ?1 AND "providerId" <> ?2
			AND "providerId" IN (SELECT value FROM json_each(?4))))`)
		.bind(userId, provider, emailEnabled ? 1 : 0, JSON.stringify(enabled)).run();
	return meta.changes > 0;
}

/**
 * Removes the person: their mailboxes with the sealed passwords and tokens, grants, agents, drafts record, asks, activity and
 * sign-in, then takes back their mailboxes' provider sign-ins (src/mailboxes/oauth/tokens.ts).
 * Every table of ours and of better-auth hangs on `user` with ON DELETE CASCADE; the counters that do not (by person, and by address for sign-in) are removed here.
 */
export async function deleteAccount(env: Env, userId: string, email: string): Promise<void> {
	const db = env.DB;
	const { results: signedIn } = await db.prepare("SELECT id, auth, username, secret_enc AS secretEnc FROM mailbox WHERE user_id = ?1 AND auth <> 'password'").bind(userId).all<Removed>();
	const [, , domains] = await db.batch<ProviderHeld>([
		db.prepare("DELETE FROM usage_day WHERE user_id = ?1").bind(userId),
		db.prepare("DELETE FROM attempt WHERE key LIKE ?1 OR key = ?2").bind(`%:${userId}`, `code:${email}`),
		db.prepare("DELETE FROM inbox_domain WHERE user_id = ?1 RETURNING id, config_enc AS sealed").bind(userId),
		db.prepare(`DELETE FROM "user" WHERE id = ?1`).bind(userId),
	]);
	for (const box of signedIn) await forgetSignIn(env, box);
	for (const domain of domains?.results ?? []) if (domain.sealed) await releaseProvider(env, domain);
}
