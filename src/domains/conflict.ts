// Whether a domain's mail already goes somewhere else: its MX names hosts that are not its provider's, or any host while it has no
// provider yet. Pointing the MX away would move all of that mail, so the panel says so and names a subdomain kept for agents. Told,
// never kept, and it blocks nothing.
import { exchangersIn, FOUND, lookup } from "../core/dns.ts";
import { apexOf } from "./names.ts";

/** `hosts`: the other mail exchangers, at most HOSTS_SHOWN. `suggest`: a subdomain for agents, when the name is the apex. */
export type ApexConflict = { hosts: string[]; suggest: string | null };

const HOSTS_SHOWN = 5;
export const AGENTS_LABEL = "agents";

/** The conflict at `name` against the hosts its provider uses (none: every MX counts); null when there is none, or DNS did not answer. */
export async function apexConflictOf(name: string, ours: readonly string[]): Promise<ApexConflict | null> {
	const mx = await lookup(name, "MX");
	if (!mx || mx.status !== FOUND) return null;
	const others = exchangersIn(mx.data).filter((host) => !ours.includes(host));
	if (others.length === 0) return null;
	return { hosts: others.slice(0, HOSTS_SHOWN), suggest: apexOf(name) === name ? `${AGENTS_LABEL}.${name}` : null };
}
