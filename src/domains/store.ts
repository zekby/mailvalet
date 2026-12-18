// A person's own domains (`inbox_domain`, `domain_claim`, migrations/0003_domains.sql): adding one, reading them, removing one. The
// DNS check that proves and keeps one is check.ts. Only in the browser (src/panel/routes/domains.ts): no tool changes a domain.
import { randomId } from "../core/crypto.ts";
import { DAY_SECONDS, type Env } from "../core/env.ts";
import { DOMAINS_MAX, type DomainProvider, domainName, provisioningOn, sharedDomains, underShared } from "./names.ts";

const ID_BYTES = 12;
const TOKEN_BYTES = 18;
/** How long a claim waits for its TXT record: DNS can take hours to show a new one. */
export const CLAIM_SECONDS = 3 * DAY_SECONDS;
/** Where the proof goes, and what it says. */
export const CLAIM_LABEL = "_mailvalet";
export const claimValue = (token: string): string => `mailvalet-verify=${token}`;
/** Cloudflare Email Routing's mail exchangers: a `cloudflare` domain's MX names these. */
export const CLOUDFLARE_MX = ["route1.mx.cloudflare.net", "route2.mx.cloudflare.net", "route3.mx.cloudflare.net"];

export type Ownership = "pending" | "verified" | "lapsed";
export type Receiving = "unchecked" | "ready" | "failing";
export type Sending = "off" | "ready" | "suspended";

export type DomainRow = {
	id: string;
	name: string;
	provider: DomainProvider;
	ownership: Ownership;
	receiving: Receiving;
	sending: Sending;
	/** Agent inboxes made on it. */
	inboxes: number;
	verifiedAt: number | null;
	checkedAt: number | null;
	createdAt: number;
};

/** A DNS record the person adds at their DNS host, and what it is for. */
export type DnsRecord = { type: "TXT" | "MX"; name: string; value: string; priority: number | null; purpose: "ownership" | "receiving" };
/** One check of the domain's DNS: its outcome code (src/domains/check.ts). */
export type DomainCheck = { kind: string; outcome: string; at: number };
/** One domain, the records it needs, until when its claim waits, and its newest checks. */
export type DomainView = DomainRow & { records: DnsRecord[]; claimEndsAt: number | null; checks: DomainCheck[] };

const ROW = `SELECT d.id, d.name, d.provider, d.ownership, d.receiving, d.sending, d.verified_at AS verifiedAt, d.checked_at AS checkedAt, d.created_at AS createdAt,
	(SELECT count(*) FROM inbox_binding b WHERE b.domain_id = d.id) AS inboxes FROM inbox_domain d`;
const CHECKS_SHOWN = 10;

export type Added = { id: string } | { error: "provisioning_off" | "bad_name" | "shared" | "yours" | "too_many"; said: string };

/** Adds the domain as pending, with a new claim. Nothing is asked of DNS yet. */
export async function addDomain(env: Pick<Env, "DB" | "INBOX_DOMAINS" | "INBOX_PROVISIONING">, userId: string, text: string, provider: DomainProvider, now: number): Promise<Added> {
	if (!provisioningOn(env)) return { error: "provisioning_off", said: "This copy of Mailvalet takes no new domains now." };
	const name = domainName(text);
	if (!name) return { error: "bad_name", said: "Give a domain name, like agents.example.com." };
	if (underShared(sharedDomains(env), name)) return { error: "shared", said: "That domain is one of this copy's shared domains: make inboxes on it without adding it." };
	const id = randomId(ID_BYTES);
	const [added] = await env.DB.batch<{ id: string }>([
		env.DB.prepare(
			`INSERT INTO inbox_domain (id, user_id, name, provider, revision, created_at)
			 SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE (SELECT count(*) FROM inbox_domain WHERE user_id = ?2) < ?7 ON CONFLICT DO NOTHING RETURNING id`,
		).bind(id, userId, name, provider, randomId(ID_BYTES), now, DOMAINS_MAX),
		env.DB.prepare("INSERT INTO domain_claim (domain_id, token, expires_at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM inbox_domain WHERE id = ?1)").bind(id, randomId(TOKEN_BYTES), now + CLAIM_SECONDS),
	]);
	if (added?.results[0]) return { id };
	const mine = await env.DB.prepare("SELECT 1 FROM inbox_domain WHERE user_id = ?1 AND name = ?2").bind(userId, name).first();
	return mine ? { error: "yours", said: "You added that domain already." } : { error: "too_many", said: `One person can add ${DOMAINS_MAX} domains.` };
}

/** A new token for a pending domain whose claim ended. A proven or lapsed domain keeps its token: its record may still stand. */
export async function renewClaim(db: D1Database, domainId: string, now: number): Promise<void> {
	await db.prepare("UPDATE domain_claim SET token = ?2, expires_at = ?3 WHERE domain_id = ?1").bind(domainId, randomId(TOKEN_BYTES), now + CLAIM_SECONDS).run();
}

export async function domainsOf(db: D1Database, userId: string): Promise<DomainRow[]> {
	const { results } = await db.prepare(`${ROW} WHERE d.user_id = ?1 ORDER BY d.name`).bind(userId).all<DomainRow>();
	return results;
}

/** The records a domain needs at its DNS host. */
function recordsOf(row: DomainRow, token: string): DnsRecord[] {
	const ownership: DnsRecord = { type: "TXT", name: `${CLAIM_LABEL}.${row.name}`, value: claimValue(token), priority: null, purpose: "ownership" };
	const mx = CLOUDFLARE_MX.map((host, index): DnsRecord => ({ type: "MX", name: row.name, value: host, priority: index + 1, purpose: "receiving" }));
	return [ownership, ...mx];
}

export async function domainView(db: D1Database, userId: string, id: string): Promise<DomainView | null> {
	const row = await db.prepare(`${ROW} WHERE d.id = ?1 AND d.user_id = ?2`).bind(id, userId).first<DomainRow>();
	if (!row) return null;
	const claim = await db.prepare("SELECT token, expires_at AS expiresAt FROM domain_claim WHERE domain_id = ?1").bind(id).first<{ token: string; expiresAt: number }>();
	const { results: checks } = await db.prepare("SELECT kind, outcome, at FROM domain_operation WHERE domain_id = ?1 ORDER BY at DESC, id DESC LIMIT ?2").bind(id, CHECKS_SHOWN).all<DomainCheck>();
	return { ...row, records: claim ? recordsOf(row, claim.token) : [], claimEndsAt: row.ownership === "pending" ? (claim?.expiresAt ?? null) : null, checks };
}

/** Removes the domain and the agent inboxes on it, with their grants (cascade). Their folders and mail stay in the landing mailboxes. */
export async function removeDomain(db: D1Database, userId: string, id: string): Promise<boolean> {
	const [, removed] = await db.batch<{ id: string }>([
		db.prepare("DELETE FROM mailbox WHERE user_id = ?2 AND id IN (SELECT mailbox_id FROM inbox_binding WHERE domain_id = ?1)").bind(id, userId),
		db.prepare("DELETE FROM inbox_domain WHERE id = ?1 AND user_id = ?2 RETURNING id").bind(id, userId),
	]);
	return (removed?.results.length ?? 0) > 0;
}
