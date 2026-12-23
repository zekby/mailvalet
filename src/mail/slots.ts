// An agent's sends a day in one mailbox (`send_slot` in migrations/0000_init.sql). Both ways a mail leaves take a slot first: send_mail
// under a `full` grant (src/tools/send.ts), and the person's yes to a send that waited (src/asks/run.ts).
import { randomId } from "../core/crypto.ts";
import { DAY_SECONDS } from "../core/env.ts";
import type { DraftRow } from "./drafts.ts";
import type { Said } from "../core/said.ts";
import type { GrantedMailbox } from "../grants/store.ts";
import { reachedRefusal } from "../grants/outreach-said.ts";
import { daySpent, sendsADay } from "../grants/rules.ts";
import { type Reach, reachedOf, since } from "./outreach.ts";
import { MailServerError } from "./server.ts";

const ID_BYTES = 12;
/** More people than any limit counts: what a limit that is not set compares with. */
const NO_LIMIT = 1_000_000_000;

export const UNSURE = "Delivery is uncertain. Check Sent before writing another draft. This draft cannot be sent again.";
export const CHANGED = "The draft, approval or access changed. Check the mailbox and the grant before trying again.";

/** The slots this agent took in this mailbox in the last 24 hours: what a grant's `perDay` counts. */
export async function slotsLastDay(db: D1Database, userId: string, clientId: string, mailboxId: string, now: number): Promise<number> {
	const n = await db.prepare("SELECT count(*) AS n FROM send_slot WHERE user_id = ?1 AND client_id = ?2 AND mailbox_id = ?3 AND at > ?4").bind(userId, clientId, mailboxId, now - DAY_SECONDS).first<number>("n");
	return n ?? 0;
}

/** Claim the owned draft, one unit of capacity and the people it reaches (`reach`, from `checkSend`) in a single transaction.
 * Both delivery paths use the same gate after reading the remote draft. The mailbox's limits on outreach must still be the ones the
 * draft was checked against. A declined reservation leaves the draft intact.
 */
export async function takeSlot(db: D1Database, draft: DraftRow, box: GrantedMailbox, { contacts, limits, stored }: Reach, now: number, askId: string | null = null): Promise<string | null> {
	const id = randomId(ID_BYTES);
	const people = JSON.stringify(contacts.map((one) => ({ a: one.addressKey, d: one.domainKey })));
	const [slot] = await db.batch<{ id: string }>([
		db.prepare(`INSERT INTO send_slot (id, user_id, client_id, mailbox_id, email_id, state, at)
			SELECT ?1, d.user_id, d.client_id, d.mailbox_id, d.email_id, 'held', ?6
			FROM draft d JOIN "grant" g ON g.user_id = d.user_id AND g.client_id = d.client_id AND g.mailbox_id = d.mailbox_id
			WHERE d.user_id = ?2 AND d.client_id = ?3 AND d.mailbox_id = ?4 AND d.email_id = ?5
			AND d.created_at = ?7 AND d.reply_to IS ?8 AND coalesce(g.revision, '') = ?9
			AND (g.expires_at IS NULL OR g.expires_at > ?6)
			AND NOT EXISTS (SELECT 1 FROM setting WHERE user_id = ?2 AND paused_at IS NOT NULL)
			AND ((?10 IS NULL AND g.level = 'full' AND NOT EXISTS (SELECT 1 FROM ask WHERE mailbox_id = ?4 AND email_id = ?5))
				OR (g.level IN ('ask', 'full') AND EXISTS (SELECT 1 FROM ask WHERE id = ?10 AND mailbox_id = ?4 AND email_id = ?5
					AND user_id = ?2 AND client_id = ?3 AND state = 'running')))
			AND (SELECT count(*) FROM send_slot WHERE user_id = ?2 AND client_id = ?3 AND mailbox_id = ?4 AND at > ?11) < ?12
			AND (SELECT outreach FROM mailbox WHERE id = ?4) = ?13
			AND (?14 = 0 OR (
				(SELECT count(*) FROM outreach WHERE mailbox_id = ?4 AND at > ?11) + ?14 <= ?15
				AND (SELECT count(*) FROM outreach WHERE mailbox_id = ?4 AND at > ?6 - 3600) + ?14 <= ?16
				AND (SELECT count(*) FROM outreach WHERE mailbox_id = ?4 AND client_id = ?3 AND at > ?11) + ?14 <= ?17
				AND NOT EXISTS (SELECT 1 FROM outreach WHERE mailbox_id = ?4 AND at > ?19 AND address_key IN (SELECT json_extract(value, '$.a') FROM json_each(?18)))
				AND NOT EXISTS (SELECT 1 FROM outreach WHERE mailbox_id = ?4 AND at > ?20 AND domain_key IN (SELECT json_extract(value, '$.d') FROM json_each(?18)))))
			RETURNING id`)
			.bind(id, draft.userId, draft.clientId, box.id, draft.emailId, now, draft.createdAt, draft.replyTo, box.revision, askId, now - DAY_SECONDS, sendsADay(box.rules),
				stored, contacts.length, limits.perDay ?? NO_LIMIT, limits.perHour ?? NO_LIMIT, box.rules.send?.outreachPerDay ?? NO_LIMIT, people, since(limits.addressDays, now), since(limits.domainDays, now)),
		db.prepare(`INSERT INTO outreach (slot_id, mailbox_id, client_id, address_key, domain_key, at)
			SELECT ?1, ?2, ?3, json_extract(value, '$.a'), json_extract(value, '$.d'), ?4 FROM json_each(?5) WHERE EXISTS (SELECT 1 FROM send_slot WHERE id = ?1)`)
			.bind(id, box.id, draft.clientId, now, people),
		db.prepare(`DELETE FROM draft WHERE mailbox_id = ?1 AND email_id = ?2 AND EXISTS (SELECT 1 FROM send_slot WHERE id = ?3)`)
			.bind(box.id, draft.emailId, id),
	]);
	return slot?.results[0]?.id ?? null;
}

/** Why `takeSlot` declined a draft that `checkSend` let through: another send took the room since, or the draft or a rule changed. */
export async function slotRefusal(db: D1Database, draft: DraftRow, box: GrantedMailbox, reach: Reach, now: number): Promise<Said | null> {
	if ((await slotsLastDay(db, draft.userId, draft.clientId, box.id, now)) >= sendsADay(box.rules)) return daySpent(box.rules);
	return reachedRefusal(reach.limits, box.rules, reach.contacts.length, await reachedOf(db, box, draft.clientId, reach, now), now);
}

/** The mail left: the slot stays taken, and so do the people it reached. Recipients the server refused (`refused`) are given back. */
export async function keepSlot(db: D1Database, id: string, { contacts }: Reach, refused: readonly string[]): Promise<void> {
	const missed = contacts.filter((one) => refused.includes(one.address)).map((one) => one.addressKey);
	await db.batch([
		db.prepare("UPDATE send_slot SET state = 'sent' WHERE id = ?1").bind(id),
		db.prepare("DELETE FROM outreach WHERE slot_id = ?1 AND address_key IN (SELECT value FROM json_each(?2))").bind(id, JSON.stringify(missed)),
	]);
}

/**
 * Whether a failed send left nothing behind: the mail server answered and turned the send (or the password) down. Anything else,
 * a connection that ended or an answer that never came, leaves open whether the mail left.
 */
export const turnedDown = (error: unknown): boolean => error instanceof MailServerError && error.fault !== "unreachable";

/** After a send that failed: a send the server turned down gives back its slot and the people it reached; one it did not answer keeps both, as `unsure`. */
export async function settleSlot(db: D1Database, id: string, error: unknown): Promise<void> {
	if (turnedDown(error)) await db.batch([db.prepare("DELETE FROM outreach WHERE slot_id = ?1").bind(id), db.prepare("DELETE FROM send_slot WHERE id = ?1").bind(id)]);
	else await db.prepare("UPDATE send_slot SET state = 'unsure' WHERE id = ?1").bind(id).run();
}
