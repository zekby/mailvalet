// The person's agent inboxes (`mailbox` rows with `via_id`, migrations/0002_addresses.sql): listing, changing and removing one. Made
// in make.ts. Only in the browser (src/panel/routes/inboxes.ts); no tool of an agent or a manager changes or removes one.
import { DAY_SECONDS, type Env } from "../core/env.ts";
import { type Binding, bindingApart, HOLD_COLUMNS, HOLD_JOIN, type Hold, type HoldEnv, mayHold } from "../domains/hold.ts";
import { MailServerError } from "../mail/server.ts";
import { type Accept, acceptOf } from "./accept.ts";
import { DELIVERED, turnedAwayKey } from "./claim.ts";
import { type Outreach, outreachOf } from "../grants/outreach.ts";
import { NONE_LATELY, type ReachedLately, reachedLately } from "../mail/outreach.ts";
import { moveInbox } from "./move.ts";

const HOUR_SECONDS = 3600;

export type InboxRow = {
	id: string;
	address: string;
	/** The connected mailbox its mail is written into. */
	landing: { id: string; address: string };
	/** `reconnect`: the landing mailbox needs its password. `rule`: the stored sender rule does not fit, so no mail is let in. */
	problem: "reconnect" | "rule" | null;
	accept: Accept | null;
	/** Its limits on outreach. Null: the stored ones do not fit, so no agent opens it until they are saved again. */
	outreach: Outreach | null;
	/** People its agents reached by outreach lately; recorded only while a limit counts them. */
	reached: ReachedLately;
	/** Agents with access to it now. */
	agents: number;
	/** Mails let in and turned away in the last 24 hours. */
	taken: number;
	turnedAway: number;
	createdAt: number;
	/**
	 * What it holds now (src/domains/hold.ts): its kind of domain, whether it sends, whether it is paused. Null: its domain no longer
	 * holds it, so it takes no mail and opens nothing.
	 */
	hold: Hold | null;
};

/** The connected mailboxes an inbox's mail can land in, by address. */
export async function landingsOf(db: D1Database, userId: string): Promise<{ id: string; name: string }[]> {
	const { results } = await db.prepare("SELECT id, address AS name FROM mailbox WHERE user_id = ?1 AND via_id IS NULL ORDER BY address COLLATE NOCASE, id").bind(userId).all<{ id: string; name: string }>();
	return results;
}

/** A change of one inbox: who may write to it, whether it is paused, and the connected mailbox its mail lands in. */
export type InboxChange = { accept?: Accept; paused?: boolean; landing?: string };
export type Changed = "changed" | "not_found" | "no_landing" | MailServerError;

/** Changes what `change` names, the landing mailbox last: its folder is made there before the inbox moves. */
export async function changeInbox(env: Env, userId: string, id: string, change: InboxChange, now: number): Promise<Changed> {
	const db = env.DB;
	const known = await db.prepare("SELECT 1 FROM mailbox WHERE id = ?1 AND user_id = ?2 AND via_id IS NOT NULL").bind(id, userId).first();
	if (!known) return "not_found";
	if (change.accept) await db.prepare("UPDATE mailbox SET accept = ?3 WHERE id = ?1 AND user_id = ?2 AND via_id IS NOT NULL").bind(id, userId, JSON.stringify(change.accept)).run();
	if (change.paused !== undefined) await db.prepare("UPDATE inbox_binding SET paused_at = ?3 WHERE mailbox_id = ?1 AND user_id = ?2").bind(id, userId, change.paused ? now : null).run();
	return change.landing ? moveInbox(env, userId, id, change.landing, now) : "changed";
}

/** Removes the inbox with its grants (cascade). Its folder and the mail in it stay in the landing mailbox: they are the person's. */
export async function removeInbox(db: D1Database, userId: string, id: string): Promise<boolean> {
	return (await db.prepare("DELETE FROM mailbox WHERE id = ?1 AND user_id = ?2 AND via_id IS NOT NULL RETURNING id").bind(id, userId).first()) !== null;
}

type Stored = Binding & { id: string; userId: string; address: string; landingId: string; landingAddress: string; error: string | null; accept: string; outreach: string; agents: number; taken: number; turnedAway: number; createdAt: number };

export async function inboxesOf(env: { DB: D1Database } & HoldEnv, userId: string, now: number): Promise<InboxRow[]> {
	const lately = await reachedLately(env.DB, userId, now);
	const { results } = await env.DB
		.prepare(
			`SELECT m.id, m.user_id AS userId, m.address, l.id AS landingId, l.address AS landingAddress, l.error, m.accept, m.outreach, m.created_at AS createdAt, ${HOLD_COLUMNS},
				(SELECT count(*) FROM "grant" g WHERE g.user_id = ?1 AND g.mailbox_id = m.id AND (g.expires_at IS NULL OR g.expires_at > ?2)) AS agents,
				(SELECT count(*) FROM activity a WHERE a.user_id = ?1 AND a.mailbox_id = m.id AND a.tool = ?3 AND a.at > ?2 - ?4) AS taken,
				(SELECT coalesce(sum(n), 0) FROM attempt WHERE key = ?5 || m.id AND hour > (?2 - ?4) / ?6) AS turnedAway
			 FROM mailbox m JOIN mailbox l ON l.id = m.via_id ${HOLD_JOIN("m")} WHERE m.user_id = ?1 ORDER BY m.address`,
		)
		.bind(userId, now, DELIVERED, DAY_SECONDS, turnedAwayKey(""), HOUR_SECONDS)
		.all<Stored>();
	return results.map((stored) => {
		const [row, binding] = bindingApart(stored);
		const accept = acceptOf(row.accept);
		return {
			id: row.id,
			address: row.address,
			landing: { id: row.landingId, address: row.landingAddress },
			problem: row.error === "reconnect" ? "reconnect" : accept ? null : "rule",
			accept,
			outreach: outreachOf(row.outreach),
			reached: lately.get(row.id) ?? NONE_LATELY,
			agents: row.agents,
			taken: row.taken,
			turnedAway: row.turnedAway,
			createdAt: row.createdAt,
			hold: mayHold(env, row, binding),
		};
	});
}
