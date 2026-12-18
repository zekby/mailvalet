// The person's agent inboxes (`mailbox` rows with `via_id`, migrations/0002_addresses.sql): making, listing, changing and removing
// one. Made only in the browser (src/panel/routes/inboxes.ts); no tool of an agent or a manager makes or removes one.
import { randomId } from "../core/crypto.ts";
import { DAY_SECONDS, type Env } from "../core/env.ts";
import { MailServerError } from "../mail/server.ts";
import { type Mailbox, mailboxColumns, withServer } from "../mailboxes/store.ts";
import { type Accept, acceptOf } from "./accept.ts";
import { folderNameOf, inboxAddress } from "./address.ts";
import { mayHold } from "./domains.ts";
import { DELIVERED, turnedAwayKey } from "./receive.ts";

export const INBOXES_MAX = 50;
const ID_BYTES = 12;
const HOUR_SECONDS = 3600;

export type InboxRow = {
	id: string;
	address: string;
	/** The connected mailbox its mail is written into. */
	landing: { id: string; address: string };
	/** `reconnect`: the landing mailbox needs its password. `rule`: the stored sender rule does not fit, so no mail is let in. */
	problem: "reconnect" | "rule" | null;
	accept: Accept | null;
	/** Agents with access to it now. */
	agents: number;
	/** Mails let in and turned away in the last 24 hours. */
	taken: number;
	turnedAway: number;
	createdAt: number;
};

export type MadeInbox = { id: string } | { error: "bad_address" | "not_your_domain" | "taken" | "too_many" | "no_landing" | "landing_failed"; said: string };

/**
 * Makes the inbox: claims the address, then its folder on the landing mailbox. Until the folder is there the inbox takes no mail
 * (src/gate/receive.ts asks the sender to try later) and no grant opens it (src/gate/scope.ts), so nothing else makes its folder.
 * The address is free again when the folder fails.
 */
export async function makeInbox(env: Env, owner: { id: string; email: string }, address: string, landingId: string, accept: Accept, now: number): Promise<MadeInbox> {
	const asked = address.trim().toLowerCase();
	if (!inboxAddress(asked)) return { error: "bad_address", said: "Use letters, digits, dots, dashes or underscores before the @, and no +." };
	if (!mayHold(env, asked, owner.email)) return { error: "not_your_domain", said: "This copy of Mailvalet takes no mail for that domain on your behalf." };
	const landing = await env.DB.prepare(`SELECT ${mailboxColumns("m")} FROM mailbox_seen m WHERE m.id = ?1 AND m.user_id = ?2 AND m.via_id IS NULL`).bind(landingId, owner.id).first<Mailbox>();
	if (!landing) return { error: "no_landing", said: "Pick one of your connected mailboxes for its mail to land in." };
	if (landing.error) return { error: "no_landing", said: "That mailbox needs connecting again first." };
	const taken = await env.DB.prepare("SELECT 1 FROM mailbox WHERE address = ?1 AND (via_id IS NOT NULL OR user_id = ?2)").bind(asked, owner.id).first();
	if (taken) return { error: "taken", said: "That address is already an agent inbox, or one of your connected mailboxes." };
	const id = randomId(ID_BYTES);
	const claimed = await env.DB.prepare(
		`INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, kind, smtp_url, via_id, folder_id, accept)
		 SELECT ?1, ?2, ?3, ?3, 'inbox:' || ?1, '', '', '', ?3, '', ?4, l.kind, NULL, l.id, NULL, ?5 FROM mailbox l
		 WHERE l.id = ?6 AND l.user_id = ?2 AND l.via_id IS NULL AND (SELECT count(*) FROM mailbox WHERE user_id = ?2 AND via_id IS NOT NULL) < ?7
		 ON CONFLICT DO NOTHING RETURNING id`,
	)
		.bind(id, owner.id, asked, now, JSON.stringify(accept), landing.id, INBOXES_MAX)
		.first<string>("id");
	if (!claimed) return { error: "too_many", said: `One person can make ${INBOXES_MAX} agent inboxes, and each address is one inbox.` };
	try {
		const name = folderNameOf(asked, id);
		const folderId = await withServer(env, landing, async (server) => (await server.shape()).folders.find((folder) => folder.name === name)?.id ?? (await server.makeFolder(name)));
		await env.DB.prepare("UPDATE mailbox SET folder_id = ?2 WHERE id = ?1").bind(id, folderId).run();
		return { id };
	} catch (error) {
		await env.DB.prepare("DELETE FROM mailbox WHERE id = ?1").bind(id).run();
		if (!(error instanceof MailServerError)) throw error;
		return { error: "landing_failed", said: `The landing mailbox did not make the inbox's folder. ${error.whole}` };
	}
}

/** The connected mailboxes an inbox's mail can land in, by address. */
export async function landingsOf(db: D1Database, userId: string): Promise<{ id: string; name: string }[]> {
	const { results } = await db.prepare("SELECT id, address AS name FROM mailbox WHERE user_id = ?1 AND via_id IS NULL ORDER BY address COLLATE NOCASE, id").bind(userId).all<{ id: string; name: string }>();
	return results;
}

export async function changeAccept(db: D1Database, userId: string, id: string, accept: Accept): Promise<boolean> {
	const changed = await db.prepare("UPDATE mailbox SET accept = ?3 WHERE id = ?1 AND user_id = ?2 AND via_id IS NOT NULL RETURNING id").bind(id, userId, JSON.stringify(accept)).first();
	return changed !== null;
}

/** Removes the inbox with its grants (cascade). Its folder and the mail in it stay in the landing mailbox: they are the person's. */
export async function removeInbox(db: D1Database, userId: string, id: string): Promise<boolean> {
	return (await db.prepare("DELETE FROM mailbox WHERE id = ?1 AND user_id = ?2 AND via_id IS NOT NULL RETURNING id").bind(id, userId).first()) !== null;
}

type Stored = { id: string; address: string; landingId: string; landingAddress: string; error: string | null; accept: string; agents: number; taken: number; turnedAway: number; createdAt: number };

export async function inboxesOf(db: D1Database, userId: string, now: number): Promise<InboxRow[]> {
	const { results } = await db
		.prepare(
			`SELECT m.id, m.address, l.id AS landingId, l.address AS landingAddress, l.error, m.accept, m.created_at AS createdAt,
				(SELECT count(*) FROM "grant" g WHERE g.user_id = ?1 AND g.mailbox_id = m.id AND (g.expires_at IS NULL OR g.expires_at > ?2)) AS agents,
				(SELECT count(*) FROM activity a WHERE a.user_id = ?1 AND a.mailbox_id = m.id AND a.tool = ?3 AND a.at > ?2 - ?4) AS taken,
				(SELECT coalesce(sum(n), 0) FROM attempt WHERE key = ?5 || m.id AND hour > (?2 - ?4) / ?6) AS turnedAway
			 FROM mailbox m JOIN mailbox l ON l.id = m.via_id WHERE m.user_id = ?1 ORDER BY m.address`,
		)
		.bind(userId, now, DELIVERED, DAY_SECONDS, turnedAwayKey(""), HOUR_SECONDS)
		.all<Stored>();
	return results.map((row) => {
		const accept = acceptOf(row.accept);
		return {
			id: row.id,
			address: row.address,
			landing: { id: row.landingId, address: row.landingAddress },
			problem: row.error === "reconnect" ? "reconnect" : accept ? null : "rule",
			accept,
			agents: row.agents,
			taken: row.taken,
			turnedAway: row.turnedAway,
			createdAt: row.createdAt,
		};
	});
}
