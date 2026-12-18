// GATE_DOMAINS: the domains this copy takes agent inbox mail for, and for each the one person who may make inboxes on it. Read at
// every use: making an inbox, each delivery, each agent call. A domain taken off the list, or given to another person, ends what
// inboxes on it do at the next mail or call, so no person can hold addresses on a domain the operator gave to someone else.
import type { Env } from "../core/env.ts";
import { normalize } from "../grants/rules.ts";

const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const OWNER = /^[^\s@,=*]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** The domains of GATE_DOMAINS, each with its person's sign-in address. A malformed entry, or a domain named twice, gives no one that domain. */
export function gateDomains(env: Pick<Env, "GATE_DOMAINS">): Map<string, string> {
	const owners = new Map<string, string | null>();
	for (const entry of (env.GATE_DOMAINS ?? "").split(",")) {
		const [domain, owner, ...extra] = entry.trim().toLowerCase().split("=");
		if (!domain || !owner || extra.length > 0 || !DOMAIN.test(domain) || !OWNER.test(owner)) continue;
		owners.set(domain, owners.has(domain) ? null : owner);
	}
	return new Map([...owners].filter((pair): pair is [string, string] => pair[1] !== null));
}

/** The domain of an address, lowercased. */
export const domainOf = (address: string): string => normalize(address).slice(normalize(address).lastIndexOf("@") + 1);

/** Whether the person signed in as `owner` may hold an inbox at `address` now. */
export const mayHold = (env: Pick<Env, "GATE_DOMAINS">, address: string, owner: string): boolean => gateDomains(env).get(domainOf(address)) === normalize(owner);

/** The domains this person may make inboxes on. */
export const domainsOf = (env: Pick<Env, "GATE_DOMAINS">, owner: string): string[] =>
	[...gateDomains(env)].filter(([, person]) => person === normalize(owner)).map(([domain]) => domain).sort();
