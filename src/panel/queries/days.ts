// The person's days: the panel counts calls by the days of their own time zone, each from its own midnight there, so a day
// across a clock change is still whole. The daily limit (src/guards/quota.ts) keeps UTC days.
import { TZDate } from "@date-fns/tz";
import { addDays, format, startOfDay } from "date-fns";

/** An IANA time zone, as "Europe/Istanbul". */
export type Zone = string;
export const ZONE_MAX = 64;

/** Whether this runtime knows `zone`. */
export function isZone(zone: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}

/** The person's last days, oldest first, today last: each one's date (as "2026-12-17") and first second. */
export type Days = { dates: string[]; starts: number[]; first: number; today: number };

export function lastDays(now: number, zone: Zone, count: number): Days {
	const today = startOfDay(new TZDate(now * 1000, zone));
	const days = Array.from({ length: count }, (_, index) => addDays(today, index - count + 1));
	const starts = days.map((day) => Math.floor(day.getTime() / 1000));
	return { dates: days.map((day) => format(day, "yyyy-MM-dd")), starts, first: starts[0] ?? 0, today: starts.at(-1) ?? 0 };
}

/** SQL: which of the days whose starts are bound as the JSON array `starts` holds `at`; 0 the oldest, -1 before them. */
export const dayIndex = (starts: string): string => `((SELECT count(*) FROM json_each(${starts}) WHERE value <= at) - 1)`;
