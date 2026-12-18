// The daily pass over proven domains (src/index.ts, the sweep's cron): each is checked again as the panel would (check.ts), so a
// proof taken out of DNS starts its grace window and, three days on, lapses the domain and closes its inboxes even when nobody
// opens the panel. The person is told when one lapses: by mail, its name and where to fix it, while their mail switch is on, and
// at their signed webhook by its id (src/notifications/hook.ts). Bounded: the domains
// checked longest ago first, at most RECHECKS_A_DAY a run, so a run's DNS questions stay few.
import { DAY_SECONDS, type Env } from "../core/env.ts";
import { logFailure } from "../core/logs.ts";
import { mayTry } from "../guards/attempts.ts";
import { mailOn, notice, smtp, type Transport } from "../mail/send.ts";
import { tellHook } from "../notifications/hook.ts";
import { mailWanted } from "../notifications/settings.ts";
import { checkRow, STORED, type Stored } from "./check.ts";

/** Domains checked in one run; each asks DNS twice. */
export const RECHECKS_A_DAY = 200;
/** A domain the person checked within this long is left for the next run. */
const RECENT_SECONDS = DAY_SECONDS / 2;
/** Lapse notices one person gets an hour. */
const NOTICES_AN_HOUR = 3;

export type Rechecked = { checked: number; lapsed: number };

async function tellLapse(env: Env, row: Stored, now: number, send: Transport | null): Promise<void> {
	await tellHook(env, row.userId, { kind: "domain_lapsed", domain: row.id }, now);
	if (!send || !(await mailWanted(env.DB, row.userId, "domains"))) return;
	if (!(await mayTry(env.DB, `domain-notice:${row.userId}`, NOTICES_AN_HOUR, now))) return;
	const owner = await env.DB.prepare(`SELECT email FROM "user" WHERE id = ?1`).bind(row.userId).first<{ email: string }>();
	if (!owner) return;
	await send(
		notice(owner.email, "A domain's agent inboxes are closed", [
			`The DNS record that proves ${row.name} is yours was missing for three days, so its agent inboxes take no mail and send none.`,
			`Put its _mailvalet TXT record back, then check the domain again: ${env.PUBLIC_URL}/panel/domains/${row.id}`,
		]),
	);
}

export async function recheckDomains(env: Env, now: number, send: Transport | null = mailOn(env) ? smtp(env) : null): Promise<Rechecked> {
	const { results } = await env.DB.prepare(`${STORED} WHERE d.ownership = 'verified' AND coalesce(d.checked_at, 0) <= ?1 ORDER BY d.checked_at LIMIT ?2`)
		.bind(now - RECENT_SECONDS, RECHECKS_A_DAY)
		.all<Stored>();
	const done: Rechecked = { checked: 0, lapsed: 0 };
	for (const row of results) {
		const outcome = await checkRow(env, row, now).catch((error: unknown) => {
			logFailure("domain_recheck_failed", error);
			return null;
		});
		if (outcome === null) continue;
		done.checked += 1;
		if (outcome !== "lapsed") continue;
		done.lapsed += 1;
		await tellLapse(env, row, now, send).catch((error: unknown) => logFailure("domain_notice_failed", error));
	}
	return done;
}
