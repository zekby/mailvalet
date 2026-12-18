// Where webhook subscriptions live (`hook` in migrations/0000_init.sql), for the MCP SDK's Events extension, and the posts that
// wait to go again. A record holds the agent's address and the secret its posts are signed with, so it is sealed as a mailbox
// password is; the columns beside it are ids and times.
import { EventsError, type WebhookRedelivery, type WebhookSubscriptionRecord, type WebhookSubscriptionStore } from "@modelcontextprotocol/server/ext/events";
import { open, randomId, seal, tokenKey } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { boxNamed, grantedMailboxes } from "../grants/store.ts";
import { NO_MAILBOX } from "../mcp/call.ts";
import { callerOf } from "./model.ts";

/** Webhooks one person's agents may hold at once. */
export const HOOKS_MAX = 10;
const RETRY_ID_BYTES = 12;
/** Posts looked at in one run of the watcher. */
const RETRIES_A_RUN = 50;

export type HookRow = { id: string; userId: string; clientId: string; mailboxId: string; record: string };

const opened = async (env: Env, row: { id: string; record: string }): Promise<WebhookSubscriptionRecord> =>
	JSON.parse(await open(await tokenKey(env.TOKEN_KEY), row.record, row.id)) as WebhookSubscriptionRecord;

/** What the agent asked to hear of, from a stored row. */
export const argumentsOf = async (env: Env, row: HookRow): Promise<Record<string, unknown>> => (await opened(env, row)).arguments;

export function hookStore(env: Env, clock: () => number): WebhookSubscriptionStore {
	const db = env.DB;
	return {
		async get(id) {
			const row = await db.prepare("SELECT id, record FROM hook WHERE id = ?1").bind(id).first<{ id: string; record: string }>();
			return row ? opened(env, row) : undefined;
		},
		async put(record) {
			const caller = callerOf(record.principal);
			// Also on a refresh: an agent that lost the mailbox keeps no webhook on it.
			const box = boxNamed(await grantedMailboxes(env, caller.userId, caller.clientId, clock()), String(record.arguments.mailbox ?? ""));
			if (!box) throw new EventsError("forbidden", NO_MAILBOX);
			const sealed = await seal(await tokenKey(env.TOKEN_KEY), JSON.stringify(record), record.id);
			await db
				.prepare(
					`INSERT INTO hook (id, user_id, client_id, mailbox_id, name, record, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
					 ON CONFLICT (id) DO UPDATE SET mailbox_id = ?4, name = ?5, record = ?6, created_at = ?7, expires_at = ?8`,
				)
				.bind(record.id, caller.userId, caller.clientId, box.id, record.name, sealed, record.createdAt, record.expiresAt)
				.run();
		},
		async delete(id) {
			return (await db.prepare("DELETE FROM hook WHERE id = ?1 RETURNING id").bind(id).first()) !== null;
		},
		async *listByName(name) {
			const { results } = await db.prepare("SELECT id, record FROM hook WHERE name = ?1").bind(name).all<{ id: string; record: string }>();
			for (const row of results) yield await opened(env, row);
		},
	};
}

/** How many webhooks the person's agents hold now, without the one being asked for again. */
export async function hooksHeld(db: D1Database, userId: string, nowMs: number): Promise<number> {
	return (await db.prepare("SELECT count(*) AS n FROM hook WHERE user_id = ?1 AND expires_at > ?2").bind(userId, nowMs).first<number>("n")) ?? 0;
}

/** The live webhooks of an event, for the watcher. */
export async function liveHooks(db: D1Database, name: string, nowMs: number): Promise<HookRow[]> {
	const { results } = await db.prepare("SELECT id, user_id AS userId, client_id AS clientId, mailbox_id AS mailboxId, record FROM hook WHERE name = ?1 AND expires_at > ?2").bind(name, nowMs).all<HookRow>();
	return results;
}

/** Keeps a post that got no yes until its next try is due. */
export async function keepRetry(db: D1Database, redelivery: WebhookRedelivery): Promise<void> {
	await db.prepare("INSERT INTO hook_retry (id, due_at, redelivery) VALUES (?1, ?2, ?3)").bind(randomId(RETRY_ID_BYTES), Date.now() + redelivery.delayMs, JSON.stringify(redelivery)).run();
}

export type Retry = { id: string; redelivery: WebhookRedelivery };

/** The posts whose next try is due, the longest waiting first. */
export async function dueRetries(db: D1Database, nowMs: number): Promise<Retry[]> {
	const { results } = await db.prepare("SELECT id, redelivery FROM hook_retry WHERE due_at <= ?1 ORDER BY due_at LIMIT ?2").bind(nowMs, RETRIES_A_RUN).all<{ id: string; redelivery: string }>();
	return results.map((row) => ({ id: row.id, redelivery: JSON.parse(row.redelivery) as WebhookRedelivery }));
}

export async function dropRetry(db: D1Database, id: string): Promise<void> {
	await db.prepare("DELETE FROM hook_retry WHERE id = ?1").bind(id).run();
}

/** Puts posts off until `dueAt`, so ones that cannot go now do not fill every run. */
export async function deferRetries(db: D1Database, ids: readonly string[], dueAt: number): Promise<void> {
	if (ids.length > 0) await db.prepare("UPDATE hook_retry SET due_at = ?2 WHERE id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(ids), dueAt).run();
}
