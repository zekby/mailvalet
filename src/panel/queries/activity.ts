// What the panel's Activity counts for a choice of agent, mailbox, tool and outcome. All of it is read from `activity`, which
// holds ids and counts only.
import { ACTIVITY_DAYS, type ActivityFilter, OUTCOMES, type Outcome, shieldIs } from "../../mcp/activity.ts";
import { dayIndex, lastDays, type Zone } from "./days.ts";

export type ActivityCounts = {
	/** One for each kept day of the choice, oldest first; `day` is its date where the person is, as "2026-12-17". */
	byDay: { day: string; calls: number }[];
	/** The calls of the chosen agent, mailbox and tool by how they ended, whatever outcome is chosen. */
	ended: Record<Outcome, number>;
};

// ?1 the person, ?2 the agent, ?3 the mailbox, ?4 the tool, ?5 a shield kind; null for every one.
const CHOSEN = `FROM activity WHERE user_id = ?1 AND (?2 IS NULL OR client_id = ?2) AND (?3 IS NULL OR mailbox_id = ?3) AND (?4 IS NULL OR tool = ?4) AND ${shieldIs(5)}`;

/** The counts of a choice, by the person's days: the ones the list's headings name. */
export async function activityCounts(db: D1Database, userId: string, only: ActivityFilter, zone: Zone, now: number): Promise<ActivityCounts> {
	const days = lastDays(now, zone, ACTIVITY_DAYS);
	const bound = [userId, only.clientId ?? null, only.mailboxId ?? null, only.tool ?? null, only.shield ?? null];
	const [ended, daily] = await Promise.all([
		db
			.prepare(`SELECT outcome, count(*) AS calls ${CHOSEN} GROUP BY outcome`)
			.bind(...bound)
			.all<{ outcome: Outcome; calls: number }>(),
		db
			.prepare(`SELECT ${dayIndex("?7")} AS day, count(*) AS calls ${CHOSEN} AND (?6 IS NULL OR outcome = ?6) AND at >= ?8 GROUP BY 1`)
			.bind(...bound, only.outcome ?? null, JSON.stringify(days.starts), days.first)
			.all<{ day: number; calls: number }>(),
	]);
	const callsOn = new Map(daily.results.map((row) => [row.day, row.calls]));
	return {
		byDay: days.dates.map((day, index) => ({ day, calls: callsOn.get(index) ?? 0 })),
		ended: Object.fromEntries(OUTCOMES.map((outcome) => [outcome, ended.results.find((row) => row.outcome === outcome)?.calls ?? 0])) as Record<Outcome, number>,
	};
}
