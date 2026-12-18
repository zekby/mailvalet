// A person's own domains (`inbox_domain`, `domain_claim`, migrations/0004_domains.sql): adding one, reading them, removing one. The
// DNS check that proves and keeps one is check.ts; its provider and carrier are setup.ts and sending.ts. Only in the browser
// (src/panel/routes/domains.ts): no tool changes a domain.
import { randomId } from "../core/crypto.ts";
import { DAY_SECONDS, type Env } from "../core/env.ts";
import { type DnsRecord, openCarrier, openProvider } from "./config.ts";
import { type ApexConflict, apexConflictOf, type CloudflareFit, cloudflareFitOf } from "./conflict.ts";
import { type CarrierKind, DOMAINS_MAX, type DomainProvider, domainName, provisioningOn, sharedDomains, underShared } from "./names.ts";
import { receivingHosts, recordsOf } from "./providers.ts";
import type { ProviderHeld } from "./setup.ts";

export type { DnsRecord } from "./config.ts";
export type { ApexConflict, CloudflareFit } from "./conflict.ts";

const ID_BYTES = 12;
const TOKEN_BYTES = 18;
/** How long a claim waits for its TXT record: DNS can take hours to show a new one. */
export const CLAIM_SECONDS = 3 * DAY_SECONDS;
/** Where a relay posts its domain's mail (src/gate/doors/relay.ts). */
export const relayEndpoint = (env: Pick<Env, "PUBLIC_URL">, domainId: string): string => `${env.PUBLIC_URL}/api/inbound/relay/${domainId}`;

export type Ownership = "pending" | "verified" | "lapsed";
export type Receiving = "unchecked" | "ready" | "failing";
export type Sending = "off" | "ready" | "suspended";

export type DomainRow = {
	id: string;
	name: string;
	/** How its mail comes (src/domains/names.ts). */
	provider: DomainProvider;
	/** How its inboxes send. */
	carrier: CarrierKind;
	ownership: Ownership;
	receiving: Receiving;
	sending: Sending;
	/** Agent inboxes made on it. */
	inboxes: number;
	verifiedAt: number | null;
	checkedAt: number | null;
	createdAt: number;
};

/** One check of the domain's DNS, or a change of its provider or carrier: its outcome code (src/domains/operations.ts). */
export type DomainCheck = { kind: string; outcome: string; at: number };
/**
 * One domain, the records it needs, until when its claim waits, and its newest checks. `endpoint`: where a `relay` domain's relay
 * posts. Told on adding and on reading one (src/domains/conflict.ts): `apexConflict`, the domain's mail already goes elsewhere;
 * `cloudflare`, its DNS is on Cloudflare, and whether the relay can be set up there in one go.
 */
export type DomainView = DomainRow & {
	records: DnsRecord[];
	claimEndsAt: number | null;
	checks: DomainCheck[];
	endpoint: string | null;
	apexConflict: ApexConflict | null;
	cloudflare: CloudflareFit | null;
};

const ROW = `SELECT d.id, d.name, d.provider, d.carrier, d.ownership, d.receiving, d.sending, d.verified_at AS verifiedAt, d.checked_at AS checkedAt, d.created_at AS createdAt,
	(SELECT count(*) FROM inbox_binding b WHERE b.domain_id = d.id) AS inboxes FROM inbox_domain d`;
const CHECKS_SHOWN = 10;

export type Added = { id: string } | { error: "provisioning_off" | "bad_name" | "shared" | "yours" | "too_many"; said: string };

/** Adds the domain as pending, with a new claim, and no provider (`none`) until the person chooses how its mail comes in. */
export async function addDomain(env: Pick<Env, "DB" | "INBOX_DOMAINS" | "INBOX_PROVISIONING">, userId: string, text: string, now: number): Promise<Added> {
	if (!provisioningOn(env)) return { error: "provisioning_off", said: "This copy of Mailvalet takes no new domains now." };
	const name = domainName(text);
	if (!name) return { error: "bad_name", said: "Give a domain name, like agents.example.com." };
	if (underShared(sharedDomains(env), name)) return { error: "shared", said: "That domain is one of this copy's shared domains: make inboxes on it without adding it." };
	const id = randomId(ID_BYTES);
	const [added] = await env.DB.batch<{ id: string }>([
		env.DB.prepare(
			`INSERT INTO inbox_domain (id, user_id, name, provider, revision, created_at)
			 SELECT ?1, ?2, ?3, 'none', ?4, ?5 WHERE (SELECT count(*) FROM inbox_domain WHERE user_id = ?2) < ?6 ON CONFLICT DO NOTHING RETURNING id`,
		).bind(id, userId, name, randomId(ID_BYTES), now, DOMAINS_MAX),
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

type Sealed = { config: string | null; carrierSealed: string | null };

/** One of the person's domains as the panel shows it. `conflict`: also ask DNS whether its mail already goes elsewhere, and where its DNS is. */
export async function domainView(env: Pick<Env, "DB" | "TOKEN_KEY" | "PUBLIC_URL" | "INBOX_MX">, userId: string, id: string, conflict = false): Promise<DomainView | null> {
	const db = env.DB;
	const row = await db.prepare(`${ROW} WHERE d.id = ?1 AND d.user_id = ?2`).bind(id, userId).first<DomainRow>();
	if (!row) return null;
	const sealed = await db.prepare("SELECT config_enc AS config, carrier_enc AS carrierSealed FROM inbox_domain WHERE id = ?1").bind(id).first<Sealed>();
	const [config, carrier] = await Promise.all([openProvider(env, id, sealed?.config ?? null), openCarrier(env, id, sealed?.carrierSealed ?? null)]);
	const claim = await db.prepare("SELECT token, expires_at AS expiresAt FROM domain_claim WHERE domain_id = ?1").bind(id).first<{ token: string; expiresAt: number }>();
	const { results: checks } = await db.prepare("SELECT kind, outcome, at FROM domain_operation WHERE domain_id = ?1 ORDER BY at DESC, id DESC LIMIT ?2").bind(id, CHECKS_SHOWN).all<DomainCheck>();
	return {
		...row,
		records: claim ? recordsOf(env, row.name, claim.token, row.provider, config, carrier) : [],
		claimEndsAt: row.ownership === "pending" ? (claim?.expiresAt ?? null) : null,
		checks,
		endpoint: row.provider === "relay" ? relayEndpoint(env, id) : null,
		apexConflict: conflict ? await apexConflictOf(row.name, receivingHosts(env, row.provider, config)) : null,
		cloudflare: conflict ? await cloudflareFitOf(row.name) : null,
	};
}

/** Removes the domain and the agent inboxes on it, with their grants (cascade), returning any sealed provider settings it held. */
export async function dropDomain(db: D1Database, userId: string, id: string): Promise<ProviderHeld | null> {
	const [, removed] = await db.batch<ProviderHeld>([
		db.prepare("DELETE FROM mailbox WHERE user_id = ?2 AND id IN (SELECT mailbox_id FROM inbox_binding WHERE domain_id = ?1)").bind(id, userId),
		db.prepare("DELETE FROM inbox_domain WHERE id = ?1 AND user_id = ?2 RETURNING id, config_enc AS sealed").bind(id, userId),
	]);
	return removed?.results[0] ?? null;
}

export const removeDomain = async (db: D1Database, userId: string, id: string): Promise<boolean> => (await dropDomain(db, userId, id)) !== null;
