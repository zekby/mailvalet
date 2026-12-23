// The panel's list of connected mailboxes, a page at a time (agent inboxes: src/panel/routes/inboxes.ts). D1 searches, narrows and orders it, so the list stays quick with many mailboxes.
import type { Agent } from "../../grants/store.ts";
import { type Outreach, outreachOf } from "../../grants/outreach.ts";
import { NONE_LATELY, type ReachedLately, reachedLately } from "../../mail/outreach.ts";
import type { MailboxAuth } from "../../mailboxes/providers.ts";
import type { Mailbox } from "../../mailboxes/store.ts";
import { facesOf } from "./faces.ts";
import { paged } from "./paging.ts";
import type { Zone } from "./days.ts";
import { trendDays, trendsOf } from "./trend.ts";

/** Narrows the list. `broken`: the mail server stopped taking its password. `unused`: no agent has access, to it or to an agent inbox that lands in it. */
export const MAILBOXES_ONLY = ["broken", "unused"] as const;
export type MailboxesOnly = (typeof MAILBOXES_ONLY)[number];
export const MAILBOXES_SORT = ["busiest", "name", "newest"] as const;
export type MailboxesSort = (typeof MAILBOXES_SORT)[number];

export const MAILBOXES_PAGE = 25;
/** An address is no longer than this (RFC 5321). */
export const ADDRESS_MAX = 254;

export type MailboxView = {
	id: string;
	address: string;
	/** The host of the mail server it is connected to. */
	server: string;
	/** `reconnect`: the server stopped taking the password or sign-in; the person connects it again. */
	problem: "reconnect" | null;
	/** How it signs in: connecting it again goes the same way. */
	auth: MailboxAuth;
	createdAt: number;
};
export type MailboxRow = MailboxView & {
	/** The agents with access to it now, and the first few of them by name. */
	agents: number;
	faces: Agent[];
	/** The agent inboxes that land in it: removing it removes them, with every agent's access to them. */
	inboxes: number;
	/** The calls that reached it on each trend day, oldest first. */
	calls: number[];
	/** Its limits on outreach. Null: the stored ones do not fit, so no agent opens it until they are saved again. */
	outreach: Outreach | null;
	/** People its agents reached by outreach lately; recorded only while a limit counts them. */
	reached: ReachedLately;
};
export type MailboxesAsk = { q: string; only: MailboxesOnly | null; sort: MailboxesSort; page: number };
export type MailboxesFound = {
	rows: MailboxRow[];
	/** The page the rows are: the one asked for, or the last one when that is past the end. */
	page: number;
	/** How many mailboxes fit the search and the filter: all the pages together. */
	total: number;
	/** How many mailboxes fit the search under each filter; `all` under none. */
	counts: Record<"all" | MailboxesOnly, number>;
};

type Stored = Pick<Mailbox, "id" | "address" | "sessionUrl" | "error" | "createdAt" | "auth">;

/** The host of the mail server a mailbox is connected to. */
export const serverOf = (sessionUrl: string): string => new URL(sessionUrl).host;

export const viewOf = (box: Stored): MailboxView => ({ id: box.id, address: box.address, server: serverOf(box.sessionUrl), problem: box.error === "reconnect" ? "reconnect" : null, auth: box.auth, createdAt: box.createdAt });

// ?1 the person, ?2 now, ?3 the start of the trend days, ?4 the search ('' for none).
// SQLite folds the case of ASCII letters only, so it folds both the address and the search.
const LISTED = `WITH held AS (SELECT mailbox_id, count(*) AS agents FROM "grant" WHERE user_id = ?1 AND (expires_at IS NULL OR expires_at > ?2) GROUP BY mailbox_id),
called AS (SELECT mailbox_id, count(*) AS recent FROM activity WHERE user_id = ?1 AND at >= ?3 AND mailbox_id IS NOT NULL GROUP BY mailbox_id),
landed AS (
	SELECT i.via_id AS landingId, count(*) AS inboxes, coalesce(sum(held.agents), 0) AS inboxAgents
	FROM mailbox i LEFT JOIN held ON held.mailbox_id = i.id WHERE i.user_id = ?1 AND i.via_id IS NOT NULL GROUP BY i.via_id
),
listed AS (
	SELECT m.id, m.address, m.session_url AS sessionUrl, m.error, m.auth, m.outreach, m.created_at AS createdAt, coalesce(held.agents, 0) AS agents, coalesce(called.recent, 0) AS recent,
		coalesce(landed.inboxes, 0) AS inboxes, coalesce(landed.inboxAgents, 0) AS inboxAgents
	FROM mailbox m LEFT JOIN held ON held.mailbox_id = m.id LEFT JOIN called ON called.mailbox_id = m.id LEFT JOIN landed ON landed.landingId = m.id
	WHERE m.user_id = ?1 AND m.via_id IS NULL AND (?4 = '' OR instr(lower(m.address), lower(?4)) > 0)
)`;

const ONLY: Record<MailboxesOnly, string> = { broken: "error = 'reconnect'", unused: "agents = 0 AND inboxAgents = 0" };
const ORDER: Record<MailboxesSort, string> = { busiest: "recent DESC, address COLLATE NOCASE, id", name: "address COLLATE NOCASE, id", newest: "createdAt DESC, address COLLATE NOCASE, id" };

type Counts = { everyone: number } & Record<MailboxesOnly, number | null>;

/** One page of the person's mailboxes, and how many fit the search under each filter. */
export async function mailboxesPage(db: D1Database, userId: string, ask: MailboxesAsk, now: number, zone: Zone): Promise<MailboxesFound> {
	const bound = [userId, now, trendDays(now, zone).first, ask.q];
	const counted = db
		.prepare(`${LISTED} SELECT count(*) AS everyone, ${MAILBOXES_ONLY.map((only) => `sum(${ONLY[only]}) AS ${only}`).join(", ")} FROM listed`)
		.bind(...bound)
		.first<Counts>()
		.then((row) => ({ all: row?.everyone ?? 0, broken: row?.broken ?? 0, unused: row?.unused ?? 0 }));
	const listed = await paged(
		ask.page,
		MAILBOXES_PAGE,
		counted.then((counts) => counts[ask.only ?? "all"]),
		async (offset) =>
			(
				await db
					.prepare(`${LISTED} SELECT id, address, sessionUrl, error, auth, outreach, createdAt, agents, inboxes FROM listed ${ask.only ? `WHERE ${ONLY[ask.only]}` : ""} ORDER BY ${ORDER[ask.sort]} LIMIT ?5 OFFSET ?6`)
					.bind(...bound, MAILBOXES_PAGE, offset)
					.all<Stored & { agents: number; inboxes: number; outreach: string }>()
			).results,
	);
	const ids = listed.rows.map((row) => row.id);
	const [trends, faces, lately] = await Promise.all([trendsOf(db, userId, "mailbox_id", ids, now, zone), facesOf(db, userId, ids, now), reachedLately(db, userId, now)]);
	const counts = await counted;
	return {
		page: listed.page,
		rows: listed.rows.map((row) => ({ ...viewOf(row), agents: row.agents, faces: faces.get(row.id) ?? [], inboxes: row.inboxes, calls: trends.get(row.id) ?? [], outreach: outreachOf(row.outreach), reached: lately.get(row.id) ?? NONE_LATELY })),
		total: counts[ask.only ?? "all"],
		counts,
	};
}
