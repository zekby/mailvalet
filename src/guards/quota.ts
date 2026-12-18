// A day's tool calls, per person and for everyone: past either limit calls are refused until the next UTC day, so the service
// stays inside its free allowance however much it is used. The operator may give one person their own limit, or none
// (`call_limit` in migrations/0000_init.sql).
import { dayString, type Env } from "../core/env.ts";

export const DAILY_CALLS = 2000;
export const DAILY_CALLS_ALL = 50_000;

/** A person's calls a day; null: no limit. */
export type DailyLimit = number | null;

const limitOf = (text: string | undefined, fallback: number): number => {
	const n = Number(text);
	return Number.isInteger(n) && n > 0 ? n : fallback;
};

/** Tool calls one person's agents may make a day on this deployment, unless the operator set them their own limit. */
export const dailyCalls = (env: Pick<Env, "DAILY_CALLS">): number => limitOf(env.DAILY_CALLS, DAILY_CALLS);
/** Tool calls everyone's agents together may make a day on this deployment. */
export const dailyCallsAll = (env: Pick<Env, "DAILY_CALLS_ALL">): number => limitOf(env.DAILY_CALLS_ALL, DAILY_CALLS_ALL);

const COUNT = "INSERT INTO usage_day (user_id, day, calls) VALUES (?1, ?2, 1) ON CONFLICT (user_id, day) DO UPDATE SET calls = calls + 1 RETURNING calls";
/**
 * Everyone's count moves only for a call inside the person's own limit (?3 the deployment's, unless the operator set theirs), read
 * after their own count moved in the same batch: calls refused for one person's limit use up nothing of what the others share.
 */
const COUNT_ALL = `INSERT INTO usage_day (user_id, day, calls)
	SELECT '', ?2, 1 WHERE (
		SELECT mine.calls <= coalesce(CASE WHEN EXISTS (SELECT 1 FROM call_limit WHERE user_id = ?1) THEN (SELECT daily_calls FROM call_limit WHERE user_id = ?1) ELSE ?3 END, mine.calls)
		FROM usage_day mine WHERE mine.user_id = ?1 AND mine.day = ?2
	)
	ON CONFLICT (user_id, day) DO UPDATE SET calls = calls + 1 RETURNING calls`;
const OWN_LIMIT = "SELECT daily_calls FROM call_limit WHERE user_id = ?1";

type OwnLimitRow = { daily_calls: number | null };

/** The person's own limit row if the operator set one, else the deployment's. */
function limitFrom(env: Env, row: OwnLimitRow | undefined): DailyLimit {
	return row === undefined ? dailyCalls(env) : row.daily_calls;
}

/** Counts one call; why it may not run, or null. The counts and the person's limit move in one batch; past days leave in the daily sweep (src/guards/sweep.ts). */
export async function countCall(env: Env, userId: string, now: number): Promise<string | null> {
	const day = dayString(now);
	const [own, all, limitRow] = await env.DB.batch<{ calls: number } | OwnLimitRow>([
		env.DB.prepare(COUNT).bind(userId, day),
		env.DB.prepare(COUNT_ALL).bind(userId, day, dailyCalls(env)),
		env.DB.prepare(OWN_LIMIT).bind(userId),
	]);
	const limit = limitFrom(env, limitRow?.results[0] as OwnLimitRow | undefined);
	if (limit === null) return null;
	const mine = (own?.results[0] as { calls: number } | undefined)?.calls ?? 0;
	if (mine > limit) return "This person's agents have made today's calls. They start again at midnight UTC.";
	const everyone = (all?.results[0] as { calls: number } | undefined)?.calls ?? 0;
	if (everyone > dailyCallsAll(env)) return "Mailvalet has reached today's free allowance for everyone. It starts again at midnight UTC.";
	return null;
}

/** The person's calls today and their limit, for the panel. */
export async function callsToday(env: Env, userId: string, now: number): Promise<{ calls: number; limit: DailyLimit }> {
	const [counted, limitRow] = await env.DB.batch<{ calls: number } | OwnLimitRow>([
		env.DB.prepare("SELECT calls FROM usage_day WHERE user_id = ?1 AND day = ?2").bind(userId, dayString(now)),
		env.DB.prepare(OWN_LIMIT).bind(userId),
	]);
	const calls = (counted?.results[0] as { calls: number } | undefined)?.calls ?? 0;
	return { calls, limit: limitFrom(env, limitRow?.results[0] as OwnLimitRow | undefined) };
}
