// "Set up with Cloudflare" (POST /domains/:id/cloudflare, README.md): with a token the person makes for this once, Mailvalet sets up
// their own Cloudflare account for one domain. `relay`, at the top of a zone: a relay Worker of the domain's own with a new secret
// (cloudflare-relay.ts), Email Routing, the catch-all to the Worker, and the proof. `records`: the records the domain needs now,
// its proof and its provider's and carrier's, but the MX Email Routing keeps itself (cloudflare-dns.ts). Everything is read first:
// a missing permission, mail that goes elsewhere, a record that is not Mailvalet's, or a catch-all in use the person did not agree
// to replace stops it before anything is written. Each step can run again with a new token. Then the domain is checked. The token
// is used in this request only: never kept, logged or answered (AGENTS.md). What a setup ended in is kept as a code.
import * as z from "zod";
import { randomId } from "../core/crypto.ts";
import { hostOf } from "../core/dns.ts";
import type { Env } from "../core/env.ts";
import { checkDomain, type Outcome } from "./check.ts";
import { type Cloudflare, CloudflareError, type CloudflareFault, cloudflareWith, type Zone, zoneOf } from "./cloudflare-api.ts";
import { planRecords, recordsAt, writeRecords } from "./cloudflare-dns.ts";
import { catchAllOf, disableWorkersDev, enableRouting, literalRules, relayScript, routingOn, scriptThere, sendAllTo, uploadRelay } from "./cloudflare-relay.ts";
import { CLOUDFLARE_SETUPS, tokensPage } from "./cloudflare-token.ts";
import { type DnsRecord, openProvider } from "./config.ts";
import { AGENTS_LABEL } from "./conflict.ts";
import { apexOf } from "./names.ts";
import { record } from "./operations.ts";
import { CLOUDFLARE_MX } from "./providers.ts";
import { type Owned, ownedDomain, SECRET_BYTES, storeProvider } from "./setup.ts";
import { type DomainView, domainView, relayEndpoint, renewClaim } from "./store.ts";

/** A Cloudflare API token as the dashboard makes it. */
const TOKEN = /^[A-Za-z0-9_-]{32,200}$/;
const HOSTS_SAID = 3;

export const CLOUDFLARE_BODY = z.object({ token: z.string().trim().regex(TOKEN), setup: z.enum(CLOUDFLARE_SETUPS), replaceCatchAll: z.boolean().default(false) });
export type CloudflareBody = z.output<typeof CLOUDFLARE_BODY>;

export type CloudflareSetError = "not_found" | "zone_not_found" | "not_apex" | "mx_conflict" | "record_conflict" | "catch_all_in_use" | CloudflareFault;
type Refused = { error: CloudflareSetError; said: string };
/**
 * What a setup did, and the domain checked after it. `script`: the relay Worker's name. `wrote`: DNS records added or changed.
 * `literalRules`: addresses whose own routing rules come before the catch-all. `tokens`: where the person deletes the token now.
 */
export type CloudflareDone = { view: DomainView; outcome: Outcome; script: string | null; wrote: number; literalRules: number; tokens: string };
export type CloudflareSet = CloudflareDone | Refused;
type Done = Omit<CloudflareDone, "view" | "outcome">;

const GONE: Refused = { error: "not_found", said: "That is no longer here." };
const refused = (error: CloudflareSetError, said: string): Refused => ({ error, said });

const CATCH_ALL_SAID: Record<"forward" | "worker", (name: string) => string> = {
	forward: (name) => `Email Routing of ${name} forwards every address without a rule of its own to another inbox now. Replace that catch-all with the relay?`,
	worker: (name) => `Email Routing of ${name} sends every address without a rule of its own to another Worker now. Replace that catch-all with the relay?`,
};

async function zoneFor(cf: Cloudflare, name: string): Promise<Zone | Refused> {
	const zone = await zoneOf(cf, name, apexOf(name) ?? name);
	return zone ?? refused("zone_not_found", `The token reaches no zone that holds ${name}. Make it for the zone ${name} is in.`);
}

/** The refusal for records that would touch ones not Mailvalet's; null when there are none. */
function clashOf(clashes: readonly DnsRecord[]): Refused | null {
	if (clashes.length === 0) return null;
	const named = [...new Set(clashes.map((one) => `${one.type} ${one.name}`))].join(", ");
	const code = clashes.some((one) => one.type === "MX") ? "mx_conflict" : "record_conflict";
	return refused(code, `Cloudflare holds other records at ${named}. Mailvalet changes only its own: remove those first, or use another name.`);
}

/** Reads the domain's view, renewing an expired pending claim first so the proof written matches what verify checks. */
async function freshView(env: Env, userId: string, id: string, now: number): Promise<DomainView | null> {
	const view = await domainView(env, userId, id);
	if (!view) return null;
	if (view.ownership === "pending" && view.claimEndsAt !== null && view.claimEndsAt <= now) {
		await renewClaim(env.DB, id, now);
		return domainView(env, userId, id);
	}
	return view;
}

/** The relay: the zone, its mail exchangers, Email Routing, the catch-all, the Worker and the proof read first; then written. */
async function relayOf(env: Env, cf: Cloudflare, userId: string, row: Owned, replace: boolean, now: number): Promise<Done | Refused> {
	const zone = await zoneFor(cf, row.name);
	if ("error" in zone) return zone;
	if (zone.name !== row.name) {
		return refused("not_apex", `Email Routing sends every address to a Worker only at the top of a zone, and ${row.name} is under ${zone.name}. Bring its mail in with Resend, then write its records here.`);
	}
	const others = (await recordsAt(cf, zone.id, "MX", row.name)).map((one) => hostOf(one.content)).filter((host) => !CLOUDFLARE_MX.includes(host));
	if (others.length > 0) {
		const hosts = others.slice(0, HOSTS_SAID).join(", ");
		return refused("mx_conflict", `${row.name} gets its mail at ${hosts} now, and Email Routing would take all of it. Add ${AGENTS_LABEL}.${row.name} for agents instead, with Resend.`);
	}
	const script = await relayScript(row.name);
	const routing = await routingOn(cf, zone.id);
	const catchAll = await catchAllOf(cf, zone.id, script);
	if ((catchAll === "forward" || catchAll === "worker") && !replace) return refused("catch_all_in_use", CATCH_ALL_SAID[catchAll](row.name));
	const rules = await literalRules(cf, zone.id).catch(() => 0);
	await scriptThere(cf, zone.account.id, script);
	const view = await freshView(env, userId, row.id, now);
	if (!view) return GONE;
	const plan = await planRecords(cf, zone.id, view.records.filter((one) => one.purpose === "ownership"));
	const clash = clashOf(plan.clashes);
	if (clash) return clash;
	const existing = row.provider === "relay" ? await openProvider(env, row.id, row.sealed) : null;
	const secret = existing?.kind === "relay" ? existing.secret : randomId(SECRET_BYTES);
	await uploadRelay(cf, zone.account.id, script, relayEndpoint(env, row.id), secret);
	if (existing?.kind !== "relay" && !(await storeProvider(env, userId, row, "relay", { kind: "relay", secret }, now))) return GONE;
	await disableWorkersDev(cf, zone.account.id, script);
	if (!routing) await enableRouting(cf, zone.id, zone.name);
	if (catchAll !== "ours") await sendAllTo(cf, zone.id, script);
	return { script, wrote: await writeRecords(cf, zone.id, plan.writes), literalRules: rules, tokens: tokensPage(zone.account.id) };
}

/** The receiving MX of a domain on Email Routing: Cloudflare adds and locks them itself. */
const routedMx = (row: Owned, one: DnsRecord): boolean => one.type === "MX" && one.purpose === "receiving" && (row.provider === "relay" || row.provider === "cloudflare");

/** The records the domain needs now, read against the zone first; then written. */
async function recordsIn(env: Env, cf: Cloudflare, userId: string, row: Owned, now: number): Promise<Done | Refused> {
	const zone = await zoneFor(cf, row.name);
	if ("error" in zone) return zone;
	const view = await freshView(env, userId, row.id, now);
	if (!view) return GONE;
	const plan = await planRecords(cf, zone.id, view.records.filter((one) => !routedMx(row, one)));
	const clash = clashOf(plan.clashes);
	if (clash) return clash;
	return { script: null, wrote: await writeRecords(cf, zone.id, plan.writes), literalRules: 0, tokens: tokensPage(zone.account.id) };
}

export async function setUpCloudflare(env: Env, userId: string, id: string, body: CloudflareBody, now: number): Promise<CloudflareSet> {
	const row = await ownedDomain(env.DB, userId, id);
	if (!row) return GONE;
	const cf = cloudflareWith(body.token);
	let done: Done | Refused;
	try {
		done = body.setup === "relay" ? await relayOf(env, cf, userId, row, body.replaceCatchAll, now) : await recordsIn(env, cf, userId, row, now);
	} catch (error) {
		if (!(error instanceof CloudflareError)) throw error;
		done = refused(error.code, error.message);
	}
	if ("error" in done) {
		if (done.error !== "not_found") await record(env.DB, id, "cloudflare", done.error, now);
		return done;
	}
	await record(env.DB, id, "cloudflare", body.setup, now);
	const checked = await checkDomain(env, userId, id, now);
	return checked ? { ...done, ...checked } : GONE;
}
