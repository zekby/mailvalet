// The panel's sends list: those that wait for the person's yes, and those that ended, a page at a time.
import { ASK_COLUMNS, type Ask } from "../../asks/store.ts";
import { paged } from "./paging.ts";

/** Which sends a page lists. `sent` holds the ones being sent now too. */
export const ASKS_ONLY = ["waiting", "sent", "declined", "failed"] as const;
export type AsksOnly = (typeof ASKS_ONLY)[number];

/** A waiting send is shown with its draft, which the mail server gives: fewer to a page. */
const WAITING_PAGE = 10;
const ANSWERED_PAGE = 25;
export const asksPageSize = (only: AsksOnly): number => (only === "waiting" ? WAITING_PAGE : ANSWERED_PAGE);

const STATES: Record<AsksOnly, string> = { waiting: "state = 'waiting'", sent: "state IN ('running', 'sent')", declined: "state = 'declined'", failed: "state = 'failed'" };
// The waiting send that ends first is first; an answered one is newest first.
const NEWEST = "decided_at DESC, id";
const ORDER: Record<AsksOnly, string> = { waiting: "created_at, id", sent: NEWEST, declined: NEWEST, failed: NEWEST };

/** `clientId`, `mailboxId`: only the sends of that agent, from that mailbox. */
export type AsksAsk = { only: AsksOnly; clientId: string | null; mailboxId: string | null; page: number };
export type AsksFound = {
	rows: Ask[];
	/** The page the rows are: the one asked for, or the last one when that is past the end. */
	page: number;
	/** How many sends fit the choice: all the pages together. */
	total: number;
	/** How many sends of that agent and mailbox there are of each kind. */
	counts: Record<AsksOnly, number>;
};

// ?1 the person, ?2 the agent, ?3 the mailbox; null for every one.
const CHOSEN = "FROM ask WHERE user_id = ?1 AND (?2 IS NULL OR client_id = ?2) AND (?3 IS NULL OR mailbox_id = ?3)";

/** One page of the person's sends. Settle them first (settleAsks), so none that ended by time still waits. */
export async function asksPage(db: D1Database, userId: string, ask: AsksAsk): Promise<AsksFound> {
	const bound = [userId, ask.clientId, ask.mailboxId];
	const size = asksPageSize(ask.only);
	const counted = db
		.prepare(`SELECT ${ASKS_ONLY.map((only) => `sum(${STATES[only]}) AS ${only}`).join(", ")} ${CHOSEN}`)
		.bind(...bound)
		.first<Record<AsksOnly, number | null>>()
		.then((row) => ({ waiting: row?.waiting ?? 0, sent: row?.sent ?? 0, declined: row?.declined ?? 0, failed: row?.failed ?? 0 }));
	const listed = await paged(
		ask.page,
		size,
		counted.then((counts) => counts[ask.only]),
		async (offset) =>
			(
				await db
					.prepare(`SELECT ${ASK_COLUMNS} ${CHOSEN} AND ${STATES[ask.only]} ORDER BY ${ORDER[ask.only]} LIMIT ?4 OFFSET ?5`)
					.bind(...bound, size, offset)
					.all<Ask>()
			).results,
	);
	const counts = await counted;
	return { rows: listed.rows, page: listed.page, total: counts[ask.only], counts };
}
