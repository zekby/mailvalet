// A person's own Resend account, reached with their key: the domain made or found there with the capabilities it is used for, its
// DNS records and whether it sends, Resend's verification of it, the webhook that tells this copy of new mail, and Resend's own
// connect link. The key goes only to RESEND_API. Every answer is read through a schema; one that does not fit is a failure, never
// taken as it came.
import { Resend } from "resend";
import * as z from "zod";
import type { DnsRecord } from "./config.ts";

export const RESEND_API = "https://api.resend.com";
/** Domains read when looking for one by name: Resend's largest page. */
const LISTED = 100;
const PAGES_MAX = 20;
const SAID_MAX = 200;

export type ProviderFault = "provider_refused" | "provider_said" | "provider_down";

/** Resend said no, or did not answer as it should. `said` is for the person. */
export class ProviderError extends Error {
	constructor(
		readonly code: ProviderFault,
		said: string,
	) {
		super(said);
	}
}

/** A client that sends the key to RESEND_API only, whatever the environment names. */
export const clientOf = (key: string): Resend => new Resend(key, { baseUrl: RESEND_API });

type Said = { data: unknown; error: { message?: string; statusCode?: number | null } | null };

/** One line of what Resend said, without control characters. */
const clip = (text: string | undefined): string => (text ?? "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, SAID_MAX);

/** Resend's answer read through `schema`. A refusal, or an answer that does not fit, throws. */
export function answerOf<S extends z.ZodType>(said: Said, schema: S): z.output<S> {
	if (said.error) {
		const status = said.error.statusCode ?? null;
		if (status === 401 || status === 403) throw new ProviderError("provider_refused", "Resend did not take the key. Make one with full access.");
		if (status !== null && status >= 400 && status < 500 && status !== 429) throw new ProviderError("provider_said", `Resend said: ${clip(said.error.message)}`);
		throw new ProviderError("provider_down", "Resend did not answer. Try again later.");
	}
	const parsed = schema.safeParse(said.data);
	if (!parsed.success) throw new ProviderError("provider_down", "Resend answered in a shape this copy does not read.");
	return parsed.data;
}

const ID = z.string().min(1).max(200);
const RECORD = z.object({
	record: z.string(),
	name: z.string().max(253),
	type: z.string(),
	value: z.string().max(4096),
	priority: z.number().int().min(0).max(65535).optional(),
	status: z.string().optional(),
});
const DOMAIN = z.object({
	id: ID,
	name: z.string(),
	status: z.string(),
	records: z.array(RECORD).max(20).default([]),
	capabilities: z.object({ sending: z.string().optional(), receiving: z.string().optional() }).optional(),
});
const LIST = z.object({ data: z.array(z.object({ id: ID, name: z.string() })).max(LISTED), has_more: z.boolean().default(false) });
const HOOK = z.object({ id: ID, signing_secret: z.string().regex(/^whsec_[A-Za-z0-9+/=]{16,200}$/) });
const HTTPS = z.url({ protocol: /^https$/ }).max(2000);
const LINKS = z.discriminatedUnion("supported", [
	z.object({ supported: z.literal(false) }),
	z.object({ supported: z.literal(true), dns_provider: z.string().max(100), links: z.array(z.object({ purpose: z.enum(["mail", "tracking"]), url: HTTPS })).max(5) }),
]);
const PURPOSES: Record<string, DnsRecord["purpose"]> = { Receiving: "receiving", SPF: "sending", DKIM: "sending" };
const TYPES = new Set<string>(["TXT", "MX", "CNAME"]);

/** One of Resend's records as the person adds it, named in full; null for one inboxes do not need (tracking). */
function recordOf(domain: string, one: z.infer<typeof RECORD>): DnsRecord | null {
	const purpose = PURPOSES[one.record];
	if (!purpose || !TYPES.has(one.type)) return null;
	const name = one.name === "" || one.name === "@" ? domain : one.name === domain || one.name.endsWith(`.${domain}`) ? one.name : `${one.name}.${domain}`;
	return { type: one.type as DnsRecord["type"], name: name.toLowerCase(), value: one.value, priority: one.type === "MX" ? (one.priority ?? 10) : null, purpose };
}

/** What the domain does at Resend: receiving when Resend is its provider, sending when Resend is its carrier. */
export type Capabilities = { receiving: "enabled" | "disabled"; sending: "enabled" | "disabled" };
export type ResendDomain = { id: string; records: DnsRecord[]; sends: boolean };
/** Statuses at which asking Resend to verify again does nothing: done, or at it already. */
const SETTLED = new Set(["verified", "pending"]);

/**
 * Whether Resend sends for the domain: sending is on, and the domain is verified or each of its sending records is, while its
 * receiving record may still wait (`partially_verified`).
 */
function sendsOf(domain: z.infer<typeof DOMAIN>): boolean {
	if (domain.capabilities?.sending === "disabled") return false;
	if (domain.status === "verified") return true;
	const sending = domain.records.filter((one) => PURPOSES[one.record] === "sending");
	return sending.length > 0 && sending.every((one) => one.status === "verified");
}

async function readDomain(client: Resend, id: string, name: string): Promise<{ status: string; found: ResendDomain }> {
	const domain = answerOf(await client.domains.get(id), DOMAIN);
	if (domain.id !== id || domain.name.toLowerCase() !== name) throw new ProviderError("provider_down", "Resend answered for another domain.");
	const records = domain.records.flatMap((one) => recordOf(name, one) ?? []);
	return { status: domain.status, found: { id, records, sends: sendsOf(domain) } };
}

/** Looks through every page of the person's Resend domains for `name` before creating one. */
async function findDomain(client: Resend, name: string): Promise<string | null> {
	let after: string | undefined;
	for (let page = 0; page < PAGES_MAX; page += 1) {
		const listed = answerOf(await client.domains.list(after ? { limit: LISTED, after } : { limit: LISTED }), LIST);
		const found = listed.data.find((one) => one.name.toLowerCase() === name);
		if (found) return found.id;
		if (!listed.has_more) return null;
		const last = listed.data.at(-1)?.id;
		if (!last || last === after) throw new ProviderError("provider_down", "Resend answered in a shape this copy does not read.");
		after = last;
	}
	throw new ProviderError("provider_down", "Resend listed more domains than this copy searches.");
}

/** The domain in the person's Resend account, made when it is not there, set to `capabilities`. */
export async function resendDomain(key: string, name: string, capabilities: Capabilities): Promise<ResendDomain> {
	const client = clientOf(key);
	const knownId = await findDomain(client, name);
	const id = knownId ?? answerOf(await client.domains.create({ name, capabilities }), z.object({ id: ID })).id;
	if (knownId) answerOf(await client.domains.update({ id, capabilities }), z.object({ id: ID }));
	return (await readDomain(client, id, name)).found;
}

/**
 * The domain as Resend has it now, read at each check. Resend checks a domain's records only when asked: a domain it has not
 * verified, and is not checking already, is asked for again, and the next check reads what it found.
 */
export async function resendState(key: string, id: string, name: string): Promise<ResendDomain> {
	const client = clientOf(key);
	const { status, found } = await readDomain(client, id, name);
	if (!SETTLED.has(status)) answerOf(await client.domains.verify(id), z.object({ id: ID }));
	return found;
}

/** A webhook in the person's Resend account that tells `endpoint` of each mail Resend receives, and its signing secret. */
export async function resendHook(key: string, endpoint: string): Promise<{ id: string; secret: string }> {
	const made = answerOf(await clientOf(key).webhooks.create({ endpoint, events: ["email.received"] }), HOOK);
	return { id: made.id, secret: made.signing_secret };
}

/** Takes the webhook out of the person's Resend account. */
export async function dropHook(key: string, id: string): Promise<void> {
	answerOf(await clientOf(key).webhooks.remove(id), z.unknown());
}

export type ResendLinks = { dnsHost: string | null; links: { purpose: "mail" | "tracking"; url: string }[] };

/** Resend's own link that sets the domain's records at a DNS host it knows, when it knows the host. */
export async function resendLinks(key: string, domainId: string): Promise<ResendLinks> {
	const found = answerOf(await clientOf(key).domains.getConnectLink(domainId), LINKS);
	return found.supported ? { dnsHost: clip(found.dns_provider) || null, links: found.links } : { dnsHost: null, links: [] };
}
