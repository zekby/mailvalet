// The one-time token "Set up with Cloudflare" asks for (cloudflare-setup.ts): the link that opens Cloudflare's account token form
// with the permissions each setup needs filled in, and where the person deletes the token after. Pure: the panel app builds its
// links from here.

/** What a setup does: the relay Worker with Email Routing on an apex (`relay`), or the DNS records the domain needs now (`records`). */
export const CLOUDFLARE_SETUPS = ["relay", "records"] as const;
export type CloudflareSetupKind = (typeof CLOUDFLARE_SETUPS)[number];

type Group = { id: string; type: "read" | "edit"; name: string };

/**
 * Cloudflare's permission groups, by id: an account token link reads an id as exactly one group, where a short key may be
 * dropped. `name` is how the token form names it.
 */
export const PERMISSIONS = {
	zone: { id: "c8fed203ed3043cba015a93ad1616f1f", type: "read", name: "Zone Read" },
	dns: { id: "4755a26eedb94da69e1066d98aa820be", type: "edit", name: "DNS Edit" },
	zoneSettings: { id: "3030687196b94b638145a3953da2b699", type: "edit", name: "Zone Settings Edit" },
	routingRules: { id: "79b3ec0d10ce4148a8f8bdc0cc5f97f2", type: "edit", name: "Email Routing Rules Edit" },
	workers: { id: "e086da7e2179491d91ee5f35b3ca210a", type: "edit", name: "Workers Scripts Edit" },
} as const satisfies Record<string, Group>;
export type Permission = keyof typeof PERMISSIONS;

/** The permissions each setup needs: the relay's Worker, Email Routing and its rule, and the records of both. */
export const NEEDS: Record<CloudflareSetupKind, readonly Permission[]> = {
	relay: ["zone", "dns", "zoneSettings", "routingRules", "workers"],
	records: ["zone", "dns"],
};

const DASH = "https://dash.cloudflare.com";
const ACCOUNT_TOKENS = `${DASH}/?to=/:account/api-tokens`;
const ACCOUNT_ID = /^[0-9a-f]{32}$/;

/** The account token form, with the setup's permissions and a name for the domain filled in. */
export function tokenTemplate(kind: CloudflareSetupKind, domain: string): string {
	const keys = NEEDS[kind].map((one) => ({ key: PERMISSIONS[one].id, type: PERMISSIONS[one].type }));
	return `${ACCOUNT_TOKENS}&permissionGroupKeys=${encodeURIComponent(JSON.stringify(keys))}&name=${encodeURIComponent(`Mailvalet ${domain}`)}`;
}

/** Where the account's API tokens are listed, to delete the one a setup used. */
export const tokensPage = (accountId: string | null): string => (accountId && ACCOUNT_ID.test(accountId) ? `${DASH}/${accountId}/api-tokens` : ACCOUNT_TOKENS);
