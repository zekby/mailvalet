// A delivery's claim (`gate_delivery`, migrations/0002_addresses.sql): taken in D1 before the gate writes a mail (receive.ts), so the
// same mail handed over again, or twice at once, is written once. An inbox's claims of an hour are what it took that hour.
import { HOUR_SECONDS } from "../guards/attempts.ts";
import { logFailure } from "../core/logs.ts";
import { rememberCall } from "../mcp/activity.ts";

/** How the activity record names the gate and what it did. */
export const GATE_CLIENT = "gate";
export const DELIVERED = "mail.delivered";
/** The counter of mails an inbox turned away, by hour (src/guards/attempts.ts). */
export const turnedAwayKey = (inboxId: string): string => `gate-turned-away:${inboxId}`;
/** A claim whose write did not finish is another try's after this long: until then the write may still land. */
const PENDING_SECONDS = 15 * 60;

/** `claimed`: this try writes the mail. `mail`: written before. `writing`: another try is writing it. `full`: the hour is taken. */
export type Claim = { claimed: true } | { mail: string } | { writing: true } | { full: true };

/**
 * Claims the delivery in one statement: a new key while the inbox's other claims this hour are fewer than `perHour`, or a claim
 * whose write did not finish within PENDING_SECONDS. Of two tries at once only one claims. A claim given back (nothing written)
 * leaves the table, so only mail written, or perhaps written, counts toward the hour.
 */
export async function claimOf(db: D1Database, key: string, inboxId: string, perHour: number, now: number): Promise<Claim> {
	const hour = now - (now % HOUR_SECONDS);
	const claimed = await db
		.prepare(
			`INSERT INTO gate_delivery (key, mailbox_id, state, mail_id, at)
			 SELECT ?1, ?2, 'pending', NULL, ?3
			 WHERE (SELECT count(*) FROM gate_delivery WHERE mailbox_id = ?2 AND at >= ?5 AND key <> ?1) < ?6
			 ON CONFLICT (key) DO UPDATE SET at = excluded.at WHERE gate_delivery.state = 'pending' AND gate_delivery.at <= ?3 - ?4 RETURNING key`,
		)
		.bind(key, inboxId, now, PENDING_SECONDS, hour, perHour)
		.first();
	if (claimed) return { claimed: true };
	const held = await db.prepare("SELECT state, mail_id FROM gate_delivery WHERE key = ?1").bind(key).first<{ state: string; mail_id: string | null }>();
	if (!held) return { full: true };
	return held.state === "done" && held.mail_id ? { mail: held.mail_id } : { writing: true };
}

/** Gives a claim back: nothing was written, so the next try writes the mail. */
export const release = (db: D1Database, key: string): Promise<unknown> => db.prepare("DELETE FROM gate_delivery WHERE key = ?1 AND state = 'pending'").bind(key).run();

/**
 * After the write: the claim done, and the mail's id in the activity record. Neither fails the delivery, which already happened. A
 * claim left pending still stops the same mail for PENDING_SECONDS, and Cloudflare does not hand over a mail it saw delivered.
 */
export async function settle(db: D1Database, inbox: { id: string; userId: string }, key: string, mail: string, now: number, started: number): Promise<void> {
	try {
		await db.prepare("UPDATE gate_delivery SET state = 'done', mail_id = ?2 WHERE key = ?1").bind(key, mail).run();
	} catch (error) {
		logFailure("gate_claim_unsettled", error);
	}
	try {
		await rememberCall(db, { userId: inbox.userId, clientId: GATE_CLIENT, mailboxId: inbox.id, tool: DELIVERED, outcome: "done", note: null, detail: { mails: [mail], count: 1 }, at: now, ms: Date.now() - started });
	} catch (error) {
		logFailure("gate_record_failed", error);
	}
}
