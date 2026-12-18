// What DNS says of a domain before it is set up, told on adding and on reading one, never kept, and blocking nothing. Whether its
// mail already goes somewhere else: its MX names hosts that are not its provider's, or any host while it has no provider yet.
// Pointing the MX away would move all of that mail, so the panel says so and names a subdomain kept for agents. And whether its DNS
// is on Cloudflare, so the panel offers the one way that fits: the relay set up in one go, or its records written there.
import { exchangersIn, FOUND, hostOf, lookup } from "../core/dns.ts";
import { apexOf } from "./names.ts";
import { CLOUDFLARE_MX } from "./providers.ts";

/** `hosts`: the other mail exchangers, at most HOSTS_SHOWN. `suggest`: a subdomain for agents, when the name is the apex. */
export type ApexConflict = { hosts: string[]; suggest: string | null };

/**
 * The domain's DNS is on Cloudflare. `relay`: the relay can be set up there in one go, since the name is the apex and no mail
 * exchanger but Cloudflare's own is set on it.
 */
export type CloudflareFit = { relay: boolean };

const HOSTS_SHOWN = 5;
export const AGENTS_LABEL = "agents";
/** The name servers Cloudflare gives every zone it serves. */
const CLOUDFLARE_NS = ".ns.cloudflare.com";

/** The conflict at `name` against the hosts its provider uses (none: every MX counts); null when there is none, or DNS did not answer. */
export async function apexConflictOf(name: string, ours: readonly string[]): Promise<ApexConflict | null> {
	const mx = await lookup(name, "MX");
	if (!mx || mx.status !== FOUND) return null;
	const others = exchangersIn(mx.data).filter((host) => !ours.includes(host));
	if (others.length === 0) return null;
	return { hosts: others.slice(0, HOSTS_SHOWN), suggest: apexOf(name) === name ? `${AGENTS_LABEL}.${name}` : null };
}

/** How `name` fits Cloudflare; null when its registrable domain's name servers are not all Cloudflare's, or DNS did not answer. */
export async function cloudflareFitOf(name: string): Promise<CloudflareFit | null> {
	const apex = apexOf(name);
	if (!apex) return null;
	const [ns, mx] = await Promise.all([lookup(apex, "NS"), lookup(name, "MX")]);
	const servers = ns?.status === FOUND ? ns.data.map(hostOf) : [];
	if (servers.length === 0 || !servers.every((server) => server.endsWith(CLOUDFLARE_NS))) return null;
	const others = mx?.status === FOUND ? exchangersIn(mx.data).filter((host) => !CLOUDFLARE_MX.includes(host)) : [];
	return { relay: apex === name && others.length === 0 };
}
