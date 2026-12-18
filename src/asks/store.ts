// Sends that wait for the person's yes (`ask` in migrations/0000_init.sql). One per draft.
// waiting -> running -> sent | failed, or waiting -> declined: by the person's no, by time, or by the agent that takes its ask back
// (`withdrawnAt`). Each step is one statement that names the state it leaves, so two answers at once land once.
import { randomId } from "../core/crypto.ts";
import { DAY_SECONDS } from "../core/env.ts";

export const ASK_DAYS = 7;
const KEPT_DAYS = 30;
const ID_BYTES = 12;
/** A send that started this long ago and never finished is told as failed: nobody is still running it. */
const STUCK_SECONDS = 300;

export type AskState = "waiting" | "running" | "sent" | "declined" | "failed";
export type Ask = {
	id: string;
	userId: string;
	clientId: string;
	mailboxId: string;
	emailId: string;
	state: AskState;
	reason: string | null;
	createdAt: number;
	decidedAt: number | null;
	expiresAt: number;
	/** When the agent took the ask back; null when it did not. */
	withdrawnAt: number | null;
	/** Grows with each change the person makes to the draft (src/asks/edit.ts). */
	revision: number;
};

/** An Ask's columns. */
export const ASK_COLUMNS = "id, user_id AS userId, client_id AS clientId, mailbox_id AS mailboxId, email_id AS emailId, state, reason, created_at AS createdAt, decided_at AS decidedAt, expires_at AS expiresAt, withdrawn_at AS withdrawnAt, revision";

export const EXPIRED = `Nobody answered in ${ASK_DAYS} days.`;
export const STUCK = "Sending did not finish. Look in the mailbox's Sent folder before sending it again.";
export const WITHDRAWN = "The agent took it back.";
/** A no that came over MCP from a manager (src/manage/sends.ts), not from the person. */
export const BY_MANAGER = "A manager declined it.";

/** Settles what time settled: waiting asks past their end are declined, sends that never finished are failed, old answers go. */
export async function settleAsks(db: D1Database, userId: string, now: number): Promise<void> {
	await db.batch([
		db.prepare("UPDATE ask SET state = 'declined', reason = ?3, decided_at = expires_at WHERE user_id = ?1 AND state = 'waiting' AND expires_at <= ?2").bind(userId, now, EXPIRED),
		db.prepare("UPDATE ask SET state = 'failed', reason = ?3 WHERE user_id = ?1 AND state = 'running' AND decided_at <= ?2").bind(userId, now - STUCK_SECONDS, STUCK),
		db.prepare("DELETE FROM ask WHERE user_id = ?1 AND state IN ('sent', 'declined', 'failed') AND decided_at <= ?2").bind(userId, now - KEPT_DAYS * DAY_SECONDS),
	]);
}

export type NewAsk = { userId: string; clientId: string; mailboxId: string; emailId: string };

/** Holds a draft's send for the person. `made` is false when this draft already had an ask, which is returned as it is. */
export async function holdSend(db: D1Database, ask: NewAsk, now: number): Promise<{ ask: Ask; made: boolean } | null> {
	const made = await db
		.prepare("INSERT INTO ask (id, user_id, client_id, mailbox_id, email_id, state, created_at, expires_at) SELECT ?1, ?2, ?3, ?4, ?5, 'waiting', ?6, ?7 WHERE EXISTS (SELECT 1 FROM draft WHERE user_id = ?2 AND client_id = ?3 AND mailbox_id = ?4 AND email_id = ?5) ON CONFLICT (mailbox_id, email_id) DO NOTHING RETURNING id")
		.bind(randomId(ID_BYTES), ask.userId, ask.clientId, ask.mailboxId, ask.emailId, now, now + ASK_DAYS * DAY_SECONDS)
		.first();
	const kept = await askOfDraft(db, ask.mailboxId, ask.emailId, ask.clientId);
	if (!kept) return null;
	return { ask: kept, made: made !== null };
}

/** Asks of a mailbox (?1) whose draft is the id ?2 now or was before the person changed it (`ask_alias`). */
const OF_DRAFT = "mailbox_id = ?1 AND (email_id = ?2 OR id = (SELECT ask_id FROM ask_alias WHERE mailbox_id = ?1 AND email_id = ?2))";

/** The ask of a draft, by its id now or by any id it had before the person changed it. */
export async function askOfDraft(db: D1Database, mailboxId: string, emailId: string, clientId: string): Promise<Ask | null> {
	return db.prepare(`SELECT ${ASK_COLUMNS} FROM ask WHERE ${OF_DRAFT} AND client_id = ?3`).bind(mailboxId, emailId, clientId).first<Ask>();
}

/** One ask of one agent, by its id. */
export async function askOf(db: D1Database, id: string, userId: string, clientId: string): Promise<Ask | null> {
	return db.prepare(`SELECT ${ASK_COLUMNS} FROM ask WHERE id = ?1 AND user_id = ?2 AND client_id = ?3`).bind(id, userId, clientId).first<Ask>();
}

/** The agent takes back an ask that still waits: nothing is sent, and the person's list shows who ended it. Null when it no longer waits. */
export async function withdraw(db: D1Database, id: string, userId: string, clientId: string, now: number): Promise<Ask | null> {
	return db
		.prepare(`UPDATE ask SET state = 'declined', reason = ?5, decided_at = ?4, withdrawn_at = ?4 WHERE id = ?1 AND user_id = ?2 AND client_id = ?3 AND state = 'waiting' RETURNING ${ASK_COLUMNS}`)
		.bind(id, userId, clientId, now, WITHDRAWN)
		.first<Ask>();
}

/** How many of this agent's sends wait on this mailbox: they count toward its sends a day. */
export async function waitingSends(db: D1Database, userId: string, clientId: string, mailboxId: string): Promise<number> {
	const n = await db.prepare("SELECT count(*) AS n FROM ask WHERE user_id = ?1 AND client_id = ?2 AND mailbox_id = ?3 AND state = 'waiting'").bind(userId, clientId, mailboxId).first<number>("n");
	return n ?? 0;
}

/** The person's asks: waiting ones first, then the newest answered. */
export async function asksOf(db: D1Database, userId: string): Promise<Ask[]> {
	const { results } = await db.prepare(`SELECT ${ASK_COLUMNS} FROM ask WHERE user_id = ?1 ORDER BY state = 'waiting' DESC, created_at DESC LIMIT 100`).bind(userId).all<Ask>();
	return results;
}

export async function waitingCount(db: D1Database, userId: string, now: number): Promise<number> {
	return (await db.prepare("SELECT count(*) AS n FROM ask WHERE user_id = ?1 AND state = 'waiting' AND expires_at > ?2").bind(userId, now).first<number>("n")) ?? 0;
}

/**
 * The person's answer. A yes moves the ask to `running` and returns it to the one caller that may now send; null when it no longer
 * waits, or, for a yes, while its draft is being changed (src/asks/edit.ts). `reason`: why, when the no is not the person's own.
 * `revision`: the draft the person saw, when the answer holds only while the send is still at it.
 */
export async function decide(db: D1Database, userId: string, id: string, yes: boolean, now: number, reason: string | null = null, revision: number | null = null): Promise<Ask | null> {
	return db
		.prepare(`UPDATE ask SET state = ?3, decided_at = ?4, reason = ?5 WHERE id = ?1 AND user_id = ?2 AND state = 'waiting' AND expires_at > ?4 AND (?3 = 'declined' OR coalesce(edit_until, 0) <= ?4) AND (?6 IS NULL OR revision = ?6) RETURNING ${ASK_COLUMNS}`)
		.bind(id, userId, yes ? "running" : "declined", now, reason, revision)
		.first<Ask>();
}

export async function finish(db: D1Database, id: string, state: "sent" | "failed", reason: string | null): Promise<void> {
	await db.prepare("UPDATE ask SET state = ?2, reason = ?3 WHERE id = ?1 AND state = 'running'").bind(id, state, reason).run();
}

/** Takes back the waiting ask of a draft that is being replaced or was sent another way, by any id the draft had. */
export async function dropWaiting(db: D1Database, mailboxId: string, emailId: string): Promise<void> {
	await db.prepare(`DELETE FROM ask WHERE ${OF_DRAFT} AND state = 'waiting'`).bind(mailboxId, emailId).run();
}
