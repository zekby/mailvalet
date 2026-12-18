// Calls by day of the agents or mailboxes on one page of a list: the small trend line of each row.
import { dayIndex, lastDays, type Zone } from "./days.ts";

/** The person's days of a trend, today included. */
export const TREND_DAYS = 7;

/** The trend days. */
export const trendDays = (now: number, zone: Zone) => lastDays(now, zone, TREND_DAYS);

/** For each of `ids`, its calls of each trend day, oldest first. `column` says what the ids name. */
export async function trendsOf(db: D1Database, userId: string, column: "client_id" | "mailbox_id", ids: string[], now: number, zone: Zone): Promise<Map<string, number[]>> {
	const days = trendDays(now, zone);
	const { results } = await db
		.prepare(`SELECT ${column} AS id, ${dayIndex("?4")} AS day, count(*) AS calls FROM activity WHERE user_id = ?1 AND at >= ?2 AND ${column} IN (SELECT value FROM json_each(?3)) GROUP BY 1, 2`)
		.bind(userId, days.first, JSON.stringify(ids), JSON.stringify(days.starts))
		.all<{ id: string; day: number; calls: number }>();
	const trends = new Map(ids.map((id) => [id, Array.from({ length: TREND_DAYS }, () => 0)]));
	for (const row of results) {
		const calls = trends.get(row.id);
		if (calls) calls[row.day] = row.calls;
	}
	return trends;
}
