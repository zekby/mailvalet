// The panel's agents list, a page at a time. D1 searches, narrows and orders it, so the list stays quick with many agents.
import { LEVELS, type Level } from "../../grants/rules.ts";
import { AGENT_ROWS } from "../../grants/store.ts";
import type { Zone } from "./days.ts";
import { paged } from "./paging.ts";
import { trendDays, trendsOf } from "./trend.ts";

/** Narrows the list. `active`: called on the person's today. `approval` and `automatic` count agents with at least one such grant. `none`: holds no mailbox. `quiet`: no call in the kept days. */
export const AGENTS_ONLY = ["active", "approval", "automatic", "none", "quiet"] as const;
export type AgentsOnly = (typeof AGENTS_ONLY)[number];
export const AGENTS_SORT = ["busiest", "latest", "name"] as const;
export type AgentsSort = (typeof AGENTS_SORT)[number];

export const AGENTS_PAGE = 25;

export type AgentRow = {
	clientId: string;
	name: string;
	keyed: boolean;
	lastCallAt: number | null;
	/** The mailboxes it holds a live grant in, and the highest level among them; null with none. */
	mailboxes: number;
	approval: number;
	automatic: number;
	top: Level | null;
	/** Its calls of each trend day, oldest first. */
	calls: number[];
};
export type AgentsAsk = { q: string; only: AgentsOnly | null; sort: AgentsSort; page: number };
export type AgentsFound = {
	rows: AgentRow[];
	/** The page the rows are: the one asked for, or the last one when that is past the end. */
	page: number;
	/** How many agents fit the search and the filter: all the pages together. */
	total: number;
	/** How many agents fit the search under each filter; `all` under none. */
	counts: Record<"all" | AgentsOnly, number>;
};

const rankOf = (level: Level): number => LEVELS.indexOf(level) + 1;
const RANK = `CASE level ${LEVELS.map((level) => `WHEN '${level}' THEN ${rankOf(level)}`).join(" ")} END`;

// ?1 the person, ?2 now, ?3 the start of today, ?4 the start of the trend days, ?5 the search ('' for none).
// SQLite folds the case of ASCII letters only, so it folds both the name and the search: a name is always found by its own letters.
const LISTED = `WITH agent AS (${AGENT_ROWS}),
held AS (SELECT client_id, count(*) AS mailboxes, sum(level = 'ask') AS approval, sum(level = 'full') AS automatic, max(${RANK}) AS top FROM "grant" WHERE user_id = ?1 AND (expires_at IS NULL OR expires_at > ?2) GROUP BY client_id),
called AS (SELECT client_id, max(at) AS lastCallAt, sum(at >= ?3) AS today, sum(at >= ?4) AS recent FROM activity WHERE user_id = ?1 GROUP BY client_id),
listed AS (
	SELECT agent.clientId, agent.name, agent.keyed, coalesce(held.mailboxes, 0) AS mailboxes,
		coalesce(held.approval, 0) AS approval, coalesce(held.automatic, 0) AS automatic,
		coalesce(held.top, 0) AS top, called.lastCallAt, coalesce(called.today, 0) AS today, coalesce(called.recent, 0) AS recent
	FROM agent LEFT JOIN held ON held.client_id = agent.clientId LEFT JOIN called ON called.client_id = agent.clientId
	WHERE ?5 = '' OR instr(lower(agent.name), lower(?5)) > 0
)`;

const ONLY: Record<AgentsOnly, string> = { active: "today > 0", approval: "approval > 0", automatic: "automatic > 0", none: "mailboxes = 0", quiet: "lastCallAt IS NULL" };
const ORDER: Record<AgentsSort, string> = { busiest: "recent DESC, name COLLATE NOCASE, clientId", latest: "coalesce(lastCallAt, 0) DESC, name COLLATE NOCASE, clientId", name: "name COLLATE NOCASE, clientId" };

type Listed = { clientId: string; name: string; keyed: number; mailboxes: number; approval: number; automatic: number; top: number; lastCallAt: number | null };
type Counts = { everyone: number } & Record<AgentsOnly, number | null>;

/** One page of the person's agents, and how many fit the search under each filter. */
export async function agentsPage(db: D1Database, userId: string, ask: AgentsAsk, now: number, zone: Zone): Promise<AgentsFound> {
	const days = trendDays(now, zone);
	const bound = [userId, now, days.today, days.first, ask.q];
	const counted = db
		.prepare(`${LISTED} SELECT count(*) AS everyone, ${AGENTS_ONLY.map((only) => `sum(${ONLY[only]}) AS ${only}`).join(", ")} FROM listed`)
		.bind(...bound)
		.first<Counts>()
		.then((row) => ({ all: row?.everyone ?? 0, active: row?.active ?? 0, approval: row?.approval ?? 0, automatic: row?.automatic ?? 0, none: row?.none ?? 0, quiet: row?.quiet ?? 0 }));
	const listed = await paged(
		ask.page,
		AGENTS_PAGE,
		counted.then((counts) => counts[ask.only ?? "all"]),
		async (offset) =>
			(
				await db
					.prepare(`${LISTED} SELECT clientId, name, keyed, mailboxes, approval, automatic, top, lastCallAt FROM listed ${ask.only ? `WHERE ${ONLY[ask.only]}` : ""} ORDER BY ${ORDER[ask.sort]} LIMIT ?6 OFFSET ?7`)
					.bind(...bound, AGENTS_PAGE, offset)
					.all<Listed>()
			).results,
	);
	const trends = await trendsOf(db, userId, "client_id", listed.rows.map((row) => row.clientId), now, zone);
	const counts = await counted;
	return {
		page: listed.page,
		rows: listed.rows.map((row) => ({
			clientId: row.clientId,
			name: row.name,
			keyed: row.keyed === 1,
			lastCallAt: row.lastCallAt,
			mailboxes: row.mailboxes,
			approval: row.approval,
			automatic: row.automatic,
			top: LEVELS[row.top - 1] ?? null,
			calls: trends.get(row.clientId) ?? [],
		})),
		total: counts[ask.only ?? "all"],
		counts,
	};
}
