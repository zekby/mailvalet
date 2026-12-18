// Counted tries per hour (`attempt` in migrations/0000_init.sql): sign-in codes for one address, mailbox connects by one person.
// Past hours leave in the daily sweep (src/guards/sweep.ts).

export const HOUR_SECONDS = 3600;

/** Counts one more try of `key` in this hour; false once the hour holds more than `max`. One statement, so two tries at once count twice. */
export async function mayTry(db: D1Database, key: string, max: number, now: number): Promise<boolean> {
	const hour = Math.floor(now / HOUR_SECONDS);
	const n = await db
		.prepare("INSERT INTO attempt (key, hour, n) VALUES (?1, ?2, 1) ON CONFLICT (key, hour) DO UPDATE SET n = n + 1 RETURNING n")
		.bind(key, hour)
		.first<number>("n");
	return (n ?? max + 1) <= max;
}

/** Counts one more try of each key in this hour, in one batch; false when any of them holds more than its `max`. */
export async function mayTryAll(db: D1Database, counters: readonly { key: string; max: number }[], now: number): Promise<boolean> {
	const hour = Math.floor(now / HOUR_SECONDS);
	const counted = await db.batch<{ n: number }>(
		counters.map(({ key }) => db.prepare("INSERT INTO attempt (key, hour, n) VALUES (?1, ?2, 1) ON CONFLICT (key, hour) DO UPDATE SET n = n + 1 RETURNING n").bind(key, hour)),
	);
	return counters.every(({ max }, index) => (counted[index]?.results[0]?.n ?? max + 1) <= max);
}
