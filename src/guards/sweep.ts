// The daily sweep (wrangler.jsonc `triggers`): every row that only time makes stale goes here, once a day, instead of on each call.
// Agents that registered themselves and were never let in (registration is open to anyone, so a script could fill the table), users
// no one can sign in as, grants past their end time, call records and drafts past ACTIVITY_DAYS, the counters of past days and
// hours, webhooks that ended, the gate's record of recent deliveries, Telegram links never used, domain checks past ACTIVITY_DAYS,
// and domains never proven whose claim ended that long ago.
import { ACTIVITY_DAYS } from "../mcp/activity.ts";
import { DAY_SECONDS, dayString, type Env } from "../core/env.ts";
import { type ProviderHeld, releaseProvider } from "../domains/setup.ts";
import { OUTREACH_KEEP_DAYS } from "../grants/outreach.ts";
import { expiredGrant } from "../grants/store.ts";

const HOUR_SECONDS = 3600;
/** Long past the day (src/guards/quota.ts) or hour (src/guards/attempts.ts) that each counter counts. */
const USAGE_KEEP_DAYS = 7;
const ATTEMPT_KEEP_HOURS = 24;
const SLOT_KEEP_DAYS = 2;
/** Cloudflare tries a mail again within hours (src/gate/receive.ts). */
const DELIVERY_KEEP_DAYS = 2;

/** Registered clients no person consented to, holding no token and no grant, a day after they registered. */
const UNUSED_CLIENTS = `DELETE FROM oauthClient WHERE "userId" IS NULL AND "createdAt" < ?1
	AND "clientId" NOT IN (SELECT "clientId" FROM oauthConsent)
	AND "clientId" NOT IN (SELECT "clientId" FROM oauthAccessToken)
	AND "clientId" NOT IN (SELECT "clientId" FROM oauthRefreshToken)
	AND "clientId" NOT IN (SELECT client_id FROM "grant")`;

/**
 * The sign-in of an OAuth agent all of whose grants are past their end time, in `table`: it ends as when the person takes the last
 * grant away (src/grants/store.ts). An agent that holds no grant row at all is left alone: it may be inside its consent.
 */
const ranOut = (table: string): string => `DELETE FROM ${table} WHERE "userId" IS NOT NULL
	AND EXISTS (SELECT 1 FROM "grant" g WHERE g.user_id = ${table}."userId" AND g.client_id = ${table}."clientId")
	AND NOT EXISTS (SELECT 1 FROM "grant" g WHERE g.user_id = ${table}."userId" AND g.client_id = ${table}."clientId" AND (g.expires_at IS NULL OR g.expires_at > ?1))`;

export type Swept = { clients: number; unproven: number; grants: number; activity: number; drafts: number; usageDays: number; attempts: number; hooks: number };

export async function sweep(db: D1Database, now: number, env?: Pick<Env, "TOKEN_KEY">): Promise<Swept> {
	const recordsBefore = now - ACTIVITY_DAYS * DAY_SECONDS;
	// better-auth writes its dates as ISO 8601 text.
	const dayAgo = new Date((now - DAY_SECONDS) * 1000).toISOString();
	const results = await db.batch<ProviderHeld>([
		db.prepare(UNUSED_CLIENTS).bind(dayAgo),
		// A provider sign-in with an address the provider has not verified makes the user but no session; nobody can use it.
		db.prepare(`DELETE FROM "user" WHERE "emailVerified" = 0 AND "createdAt" < ?1`).bind(dayAgo),
		db.prepare(ranOut("oauthRefreshToken")).bind(now),
		db.prepare(ranOut("oauthAccessToken")).bind(now),
		db.prepare(ranOut("oauthConsent")).bind(now),
		db.prepare(`DELETE FROM "grant" WHERE ${expiredGrant("?1")}`).bind(now),
		db.prepare("DELETE FROM activity WHERE at < ?1").bind(recordsBefore),
		// A draft an agent wrote and never sent stops being its to send after the same days.
		// Not while a send of it waits for the person or is under way: their yes needs the record (src/asks/run.ts).
		db.prepare("DELETE FROM draft WHERE created_at < ?1 AND NOT EXISTS (SELECT 1 FROM ask WHERE ask.mailbox_id = draft.mailbox_id AND ask.email_id = draft.email_id AND ask.state IN ('waiting', 'running'))").bind(recordsBefore),
		db.prepare("DELETE FROM usage_day WHERE day < ?1").bind(dayString(now - USAGE_KEEP_DAYS * DAY_SECONDS)),
		db.prepare("DELETE FROM attempt WHERE hour < ?1").bind(Math.floor(now / HOUR_SECONDS) - ATTEMPT_KEEP_HOURS),
		// A webhook its agent stopped asking for (src/events/hooks.ts), and a post to one that was never tried again. Both in milliseconds.
		db.prepare("DELETE FROM hook WHERE expires_at < ?1").bind((now - DAY_SECONDS) * 1000),
		db.prepare("DELETE FROM hook_retry WHERE due_at < ?1").bind((now - DAY_SECONDS) * 1000),
		// A send counts for 24 hours (src/mail/slots.ts).
		db.prepare("DELETE FROM send_slot WHERE at < ?1").bind(now - SLOT_KEEP_DAYS * DAY_SECONDS),
		db.prepare("DELETE FROM outreach WHERE at < ?1").bind(now - OUTREACH_KEEP_DAYS * DAY_SECONDS),
		db.prepare("DELETE FROM shared_send WHERE at < ?1").bind(now - SLOT_KEEP_DAYS * DAY_SECONDS),
		db.prepare("DELETE FROM gate_delivery WHERE at < ?1").bind(now - DELIVERY_KEEP_DAYS * DAY_SECONDS),
		db.prepare("DELETE FROM telegram_link WHERE expires_at <= ?1").bind(now),
		db.prepare("DELETE FROM domain_operation WHERE at < ?1").bind(recordsBefore),
		db.prepare("DELETE FROM inbox_domain WHERE ownership = 'pending' AND id IN (SELECT domain_id FROM domain_claim WHERE expires_at < ?1) RETURNING id, config_enc AS sealed").bind(recordsBefore),
	]);
	if (env) {
		for (const domain of results.at(-1)?.results ?? []) if (domain.sealed) await releaseProvider(env, domain);
	}
	const [clients, unproven, , , , grants, activity, drafts, usageDays, attempts, hooks] = results;
	const changed = (result: D1Result | undefined): number => result?.meta.changes ?? 0;
	return { clients: changed(clients), unproven: changed(unproven), grants: changed(grants), activity: changed(activity), drafts: changed(drafts), usageDays: changed(usageDays), attempts: changed(attempts), hooks: changed(hooks) };
}
