// What each provider and carrier asks of a domain's DNS: where its mail exchangers point, and the records the person adds. Pure.
import type { Env } from "../core/env.ts";
import type { CarrierConfig, DnsRecord, ProviderConfig } from "./config.ts";
import { type DomainProvider, mtaHosts } from "./names.ts";

/** Cloudflare Email Routing's mail exchangers: a `cloudflare` domain's MX names these, and so does a `relay` domain's. */
export const CLOUDFLARE_MX = ["route1.mx.cloudflare.net", "route2.mx.cloudflare.net", "route3.mx.cloudflare.net"];
/** Where the proof goes, and what it says. */
export const CLAIM_LABEL = "_mailvalet";
export const claimValue = (token: string): string => `mailvalet-verify=${token}`;

const keyOf = (one: DnsRecord): string => `${one.type} ${one.name} ${one.value}`;
const mxOf = (records: readonly DnsRecord[]): string[] => records.flatMap((one) => (one.type === "MX" && one.purpose === "receiving" ? [one.value.toLowerCase().replace(/\.$/, "")] : []));

/** The hosts a domain's MX must all name for its mail to reach this copy through its provider; none: it cannot yet. */
export function receivingHosts(env: Pick<Env, "INBOX_MX">, provider: DomainProvider, config: ProviderConfig | null): string[] {
	if (provider === "cloudflare" || provider === "relay") return CLOUDFLARE_MX;
	if (provider === "mta") return mtaHosts(env);
	return config?.kind === "resend" ? mxOf(config.records) : [];
}

/**
 * The records a domain needs at its DNS host: the proof, its provider's mail exchangers (and Resend's sending records), and a
 * Resend carrier's sending records the provider's do not hold already.
 */
export function recordsOf(env: Pick<Env, "INBOX_MX">, name: string, token: string, provider: DomainProvider, config: ProviderConfig | null, carrier: CarrierConfig | null): DnsRecord[] {
	const ownership: DnsRecord = { type: "TXT", name: `${CLAIM_LABEL}.${name}`, value: claimValue(token), priority: null, purpose: "ownership" };
	const fromProvider =
		config?.kind === "resend"
			? config.records
			: receivingHosts(env, provider, config).map((host, index): DnsRecord => ({ type: "MX", name, value: host, priority: index + 1, purpose: "receiving" }));
	const held = new Set(fromProvider.map(keyOf));
	const fromCarrier = carrier?.kind === "resend" ? carrier.records.filter((one) => one.purpose === "sending" && !held.has(keyOf(one))) : [];
	return [ownership, ...fromProvider, ...fromCarrier];
}
