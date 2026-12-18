// Checking a person's domain in DNS: the TXT record proves who owns it, its MX whether its mail reaches this copy through its
// provider, and, for a domain on Resend, what Resend found (refresh.ts). Each check is kept as an outcome code
// (`domain_operation`), never what DNS said. A domain is one person's at a time: a second person's proof takes it only when the
// first person's record is gone. The panel checks one now; the daily pass checks every proven one (sweep.ts).
import { DAY_SECONDS, type Env } from "../core/env.ts";
import { type Answer, exchangersIn, FOUND, lookup, NO_SUCH_NAME, txtOf } from "../core/dns.ts";
import { randomId } from "../core/crypto.ts";
import { sweepAgents } from "../grants/store.ts";
import { openProvider } from "./config.ts";
import type { DomainProvider } from "./names.ts";
import { record, REVISION_BYTES } from "./operations.ts";
import { CLAIM_LABEL, claimValue, receivingHosts } from "./providers.ts";
import { refreshResend } from "./refresh.ts";
import { type DomainView, domainView, renewClaim } from "./store.ts";

/** A proven domain whose record cannot be found stays its person's this long, so a DNS change or a bad hour does not end it. */
export const LAPSE_SECONDS = 3 * DAY_SECONDS;

/** What one check found. */
export type Outcome = "verified" | "still_verified" | "record_missing" | "held_by_another" | "lapsed" | "claim_renewed" | "dns_unanswered";

/** A domain as a check reads it: STORED, by id. */
export type Stored = {
	id: string;
	userId: string;
	name: string;
	provider: DomainProvider;
	ownership: string;
	verifiedAt: number | null;
	failedSince: number | null;
	sealed: string | null;
	carrierSealed: string | null;
	token: string;
	expiresAt: number;
};
export const STORED = `SELECT d.id, d.user_id AS userId, d.name, d.provider, d.ownership, d.verified_at AS verifiedAt, d.failed_since AS failedSince, d.config_enc AS sealed,
	d.carrier_enc AS carrierSealed, c.token, c.expires_at AS expiresAt FROM inbox_domain d JOIN domain_claim c ON c.domain_id = d.id`;

type CheckEnv = Pick<Env, "DB" | "TOKEN_KEY" | "PUBLIC_URL" | "INBOX_MX">;

/** Whether DNS answered: a name with records, or no such name. Anything else tells nothing. */
const answered = (answer: Answer | null): answer is Answer => answer !== null && (answer.status === FOUND || answer.status === NO_SUCH_NAME);
const proofsIn = (answer: Answer): string[] => answer.data.map(txtOf);

/** Whether the domain's mail goes to its provider: every MX is one of `hosts`. */
const routed = (answer: Answer, hosts: readonly string[]): boolean => {
	const named = exchangersIn(answer.data);
	return named.length > 0 && named.every((host) => hosts.includes(host));
};

/**
 * Takes the domain for this row when its proof is in DNS. Another person's proven row of the same name lapses first when its own
 * record is gone; while it is there, the domain stays theirs. On takeover, any former owner's inbox rows on the domain go with
 * their access so the new owner can claim those addresses without seeing historical mail.
 */
async function take(db: D1Database, row: Stored, proofs: readonly string[], now: number): Promise<Outcome> {
	const other = await db
		.prepare("SELECT d.id, c.token FROM inbox_domain d JOIN domain_claim c ON c.domain_id = d.id WHERE d.name = ?1 AND d.ownership = 'verified' AND d.id <> ?2")
		.bind(row.name, row.id)
		.first<{ id: string; token: string }>();
	if (other && proofs.includes(claimValue(other.token))) return "held_by_another";
	const { results: formerOwners } = await db
		.prepare("SELECT DISTINCT user_id AS userId FROM inbox_domain WHERE name = ?1 AND id <> ?2")
		.bind(row.name, row.id)
		.all<{ userId: string }>();
	const revision = randomId(REVISION_BYTES);
	const steps = [
		...(other ? [db.prepare("UPDATE inbox_domain SET ownership = 'lapsed', receiving = 'unchecked', sending = 'off', failed_since = NULL, revision = ?2 WHERE id = ?1 AND ownership = 'verified'").bind(other.id, revision)] : []),
		db.prepare(
			`UPDATE inbox_domain SET ownership = 'verified', verified_at = ?2, failed_since = NULL, revision = ?3 WHERE id = ?1
			 AND NOT EXISTS (SELECT 1 FROM inbox_domain WHERE name = ?4 AND ownership = 'verified' AND id <> ?1) RETURNING id`,
		).bind(row.id, now, revision, row.name),
		db.prepare(
			`DELETE FROM mailbox WHERE via_id IS NOT NULL
			 AND id IN (SELECT b.mailbox_id FROM inbox_binding b JOIN inbox_domain d ON d.id = b.domain_id WHERE d.name = ?1 AND d.id <> ?2)
			 AND EXISTS (SELECT 1 FROM inbox_domain WHERE id = ?2 AND ownership = 'verified')`,
		).bind(row.name, row.id),
	];
	const results = await db.batch<{ id: string }>(steps);
	const won = Boolean(results[other ? 1 : 0]?.results[0]);
	if (won) await Promise.all(formerOwners.map((owner) => sweepAgents(db, owner.userId, now)));
	return won ? "verified" : "held_by_another";
}

/** The owner's proof was not found: starts the grace window on first miss, and lapses after LAPSE_SECONDS without it. */
async function missing(db: D1Database, row: Stored, now: number): Promise<Outcome> {
	if (row.ownership !== "verified") return "record_missing";
	if (row.failedSince === null) {
		await db.prepare("UPDATE inbox_domain SET failed_since = ?2 WHERE id = ?1 AND failed_since IS NULL").bind(row.id, now).run();
		return "record_missing";
	}
	if (now - row.failedSince < LAPSE_SECONDS) return "record_missing";
	await db.prepare("UPDATE inbox_domain SET ownership = 'lapsed', receiving = 'unchecked', sending = 'off', failed_since = NULL, revision = ?2 WHERE id = ?1").bind(row.id, randomId(REVISION_BYTES)).run();
	return "lapsed";
}

/**
 * Checks one domain now and keeps the outcome: its proof, then, once proven, whether its MX reach its provider and what Resend
 * found for a domain on it. A domain with no provider yet (`none`) has no MX asked: its receiving stays unchecked. Sending through
 * this copy's Cloudflare follows receiving on a `cloudflare` domain, unless the operator suspended it; a person's own SMTP carrier
 * keeps the state it was set with (sending.ts), and a Resend carrier turns ready once Resend sends for the domain (refresh.ts).
 */
export async function checkRow(env: CheckEnv, row: Stored, now: number): Promise<Outcome> {
	const outcome = await outcomeOf(env, row, now);
	await env.DB.prepare("UPDATE inbox_domain SET checked_at = ?2 WHERE id = ?1").bind(row.id, now).run();
	await record(env.DB, row.id, "check", outcome, now);
	return outcome;
}

/** Checks the person's domain now. Null: no such domain of this person. */
export async function checkDomain(env: CheckEnv, userId: string, id: string, now: number): Promise<{ outcome: Outcome; view: DomainView } | null> {
	const row = await env.DB.prepare(`${STORED} WHERE d.id = ?1 AND d.user_id = ?2`).bind(id, userId).first<Stored>();
	if (!row) return null;
	const outcome = await checkRow(env, row, now);
	const view = await domainView(env, userId, id);
	return view ? { outcome, view } : null;
}

async function outcomeOf(env: CheckEnv, row: Stored, now: number): Promise<Outcome> {
	const db = env.DB;
	if (row.ownership === "pending" && row.expiresAt <= now) {
		await renewClaim(db, row.id, now);
		return "claim_renewed";
	}
	const txt = await lookup(`${CLAIM_LABEL}.${row.name}`, "TXT");
	if (!answered(txt)) return "dns_unanswered";
	const proofs = proofsIn(txt);
	if (!proofs.includes(claimValue(row.token))) return missing(db, row, now);
	const owned = row.ownership === "verified" ? "still_verified" : await take(db, row, proofs, now);
	if (owned === "held_by_another") return owned;
	if (row.ownership === "verified") await db.prepare("UPDATE inbox_domain SET verified_at = ?2, failed_since = NULL WHERE id = ?1").bind(row.id, now).run();
	const hosts = receivingHosts(env, row.provider, await openProvider(env, row.id, row.sealed));
	const mx = row.provider === "none" ? null : await lookup(row.name, "MX");
	if (answered(mx)) {
		const receiving = hosts.length > 0 && routed(mx, hosts) ? "ready" : "failing";
		await db
			.prepare(
				`UPDATE inbox_domain SET receiving = ?2, revision = ?3, sending = CASE WHEN sending = 'suspended' THEN 'suspended' WHEN carrier <> 'cloudflare' THEN sending
				 WHEN ?2 = 'ready' AND provider = 'cloudflare' THEN 'ready' ELSE 'off' END WHERE id = ?1 AND ownership = 'verified' AND provider = ?4 AND config_enc IS ?5`,
			)
			.bind(row.id, receiving, randomId(REVISION_BYTES), row.provider, row.sealed)
			.run();
	}
	await refreshResend(env, row);
	return owned;
}
