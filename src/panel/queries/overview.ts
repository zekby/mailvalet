// What the panel's Overview counts: the person's calls of the last days, by day, agent, mailbox, tool and outcome. All of it
// is read from `activity`, which holds ids and counts only.
import { OUTCOMES, type Outcome, SENT } from "../../mcp/activity.ts";
import type { Shield } from "../../core/shield.ts";
import { dayIndex, lastDays, type Zone } from "./days.ts";
import { shieldOf } from "./shield.ts";

export const OVERVIEW_DAYS = [7, 30] as const;
/** The person's days the Overview counts over, today included. */
export type OverviewDays = (typeof OVERVIEW_DAYS)[number];

/** How many agents, and how many mailboxes, the Overview names: the busiest ones. */
export const TOP = 5;

/** One of the person's days; `day` is its date, as "2026-12-17". `sent`: mails that left a mailbox. `agents`: agents that called. */
export type DayCount = { day: string; calls: number; sent: number; refused: number; agents: number };
export type Count = { id: string; calls: number };

export type Counted = {
	/** One for each day, oldest first; a day with no call has zeros. */
	byDay: DayCount[];
	ended: Record<Outcome, number>;
	/** What a call took on average, in milliseconds; null when no call was timed. */
	ms: number | null;
	agents: Count[];
	mailboxes: Count[];
	tools: Count[];
	/** When the oldest send that still waits was asked for; null when none waits. */
	waitingSince: number | null;
	/** What was kept from the agents in these days, by kind. */
	shield: Shield;
};

// Served by the index activity_of_user (user_id, at).
const RANGE = "FROM activity WHERE user_id = ?1 AND at >= ?2";

type DayRow = { day: number; calls: number; sent: number | null; agents: number; msSum: number | null; msCount: number } & Record<Outcome, number | null>;

/** A manager (src/manage/) is not among the busiest agents: it has no page of its own to open. */
const NO_MANAGER = "AND client_id NOT IN (SELECT id FROM manager WHERE user_id = ?1)";

const topOf = (db: D1Database, column: "client_id" | "mailbox_id" | "tool", limit: number, userId: string, from: number) =>
	db
		.prepare(`SELECT ${column} AS id, count(*) AS calls ${RANGE} AND ${column} IS NOT NULL ${column === "client_id" ? NO_MANAGER : ""} GROUP BY ${column} ORDER BY calls DESC, id LIMIT ${limit}`)
		.bind(userId, from)
		.all<Count>();

/** The person's calls of their last `count` days. */
export async function countedOf(db: D1Database, userId: string, count: OverviewDays, now: number, zone: Zone): Promise<Counted> {
	const days = lastDays(now, zone, count);
	const from = days.first;
	const outcomes = OUTCOMES.map((outcome) => `sum(outcome = '${outcome}') AS ${outcome}`).join(", ");
	const [daily, agents, mailboxes, tools, waitingSince, shield] = await Promise.all([
		db
			.prepare(`SELECT ${dayIndex("?3")} AS day, count(*) AS calls, sum(${SENT}) AS sent, ${outcomes}, count(DISTINCT client_id) AS agents, sum(ms) AS msSum, count(ms) AS msCount ${RANGE} GROUP BY 1`)
			.bind(userId, from, JSON.stringify(days.starts))
			.all<DayRow>(),
		topOf(db, "client_id", TOP, userId, from),
		topOf(db, "mailbox_id", TOP, userId, from),
		// Every tool and event has a row: there are few of them.
		topOf(db, "tool", 50, userId, from),
		db.prepare("SELECT min(created_at) AS at FROM ask WHERE user_id = ?1 AND state = 'waiting' AND expires_at > ?2").bind(userId, now).first<number | null>("at"),
		shieldOf(db, userId, from),
	]);
	const rows = new Map(daily.results.map((row) => [row.day, row]));
	const byDay = days.dates.map((day, index): DayCount => {
		const row = rows.get(index);
		return { day, calls: row?.calls ?? 0, sent: row?.sent ?? 0, refused: row?.refused ?? 0, agents: row?.agents ?? 0 };
	});
	const sum = (pick: (row: DayRow) => number | null): number => daily.results.reduce((total, row) => total + (pick(row) ?? 0), 0);
	const ended = Object.fromEntries(OUTCOMES.map((outcome) => [outcome, sum((row) => row[outcome])])) as Record<Outcome, number>;
	const timed = sum((row) => row.msCount);
	return { byDay, ended, ms: timed > 0 ? Math.round(sum((row) => row.msSum) / timed) : null, agents: agents.results, mailboxes: mailboxes.results, tools: tools.results, waitingSince: waitingSince ?? null, shield };
}
