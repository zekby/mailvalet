// The relay in the person's own Cloudflare account (cloudflare-setup.ts): a Worker of its own for each domain, built from
// deploy/cloudflare-email-relay/ (scripts/relay.ts), with the door address and the domain's secret, and never on workers.dev;
// Email Routing on the zone; the catch-all rule sending every address to the Worker. Reads tell what is there before anything is
// written: Email Routing on or off, what the catch-all does now, and the rules of single addresses that come before it.
import * as z from "zod";
import { type Cloudflare, foundOr } from "./cloudflare-api.ts";
import { RELAY_DATE, RELAY_SCRIPT } from "./relay-script.gen.ts";

const SCRIPT_PREFIX = "mailvalet-relay-";
/** Cloudflare's longest Worker name. */
const SCRIPT_MAX = 63;
const HASH_CHARS = 8;
const MODULE = "relay.js";
const RULES_LISTED = 50;

/**
 * The relay Worker's name for a domain: one per domain, so two domains in one account never share a door or a secret. A name
 * past SCRIPT_MAX is cut and ends in a short hash of the domain, the same at every setup.
 */
export async function relayScript(domain: string): Promise<string> {
	const whole = `${SCRIPT_PREFIX}${domain.replaceAll(".", "-")}`;
	if (whole.length <= SCRIPT_MAX) return whole;
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(domain)));
	const hash = [...digest.slice(0, HASH_CHARS / 2)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
	return `${whole.slice(0, SCRIPT_MAX - HASH_CHARS - 1).replace(/-+$/, "")}-${hash}`;
}

const ROUTING = z.object({ enabled: z.boolean() });
const ACTION = z.object({ type: z.string(), value: z.array(z.string().max(320)).max(10).default([]) });
const CATCH_ALL = z.object({ enabled: z.boolean().default(true), actions: z.array(ACTION).max(10).default([]) });
const RULE = z.object({ enabled: z.boolean().default(true), matchers: z.array(z.object({ type: z.string() })).max(20).default([]) });

/** Whether Email Routing is on for the zone. */
export const routingOn = async (cf: Cloudflare, zoneId: string): Promise<boolean> =>
	(await foundOr(cf({ path: `/zones/${zoneId}/email/routing`, need: "zoneSettings" }, ROUTING)))?.enabled ?? false;

/** What the zone's catch-all does now: takes no mail (`free`: off, or drop), sends it to this relay (`ours`), or takes it elsewhere. */
export type CatchAll = "free" | "ours" | "forward" | "worker";

export async function catchAllOf(cf: Cloudflare, zoneId: string, script: string): Promise<CatchAll> {
	const rule = await foundOr(cf({ path: `/zones/${zoneId}/email/routing/rules/catch_all`, need: "routingRules" }, CATCH_ALL));
	const action = rule?.enabled ? rule.actions[0] : undefined;
	if (!action || action.type === "drop") return "free";
	if (action.type === "worker") return action.value[0] === script ? "ours" : "worker";
	return "forward";
}

/** The enabled rules of single addresses: mail to those keeps its own way and never reaches the catch-all. */
export async function literalRules(cf: Cloudflare, zoneId: string): Promise<number> {
	const rules = await cf({ path: `/zones/${zoneId}/email/routing/rules?per_page=${RULES_LISTED}`, need: "routingRules" }, z.array(RULE).max(RULES_LISTED));
	return rules.filter((rule) => rule.enabled && rule.matchers.some((matcher) => matcher.type === "literal")).length;
}

/** Reads the Worker's workers.dev state, which tells whether the token may change the account's Workers. */
export const scriptThere = async (cf: Cloudflare, accountId: string, script: string): Promise<boolean> =>
	(await foundOr(cf({ path: `/accounts/${accountId}/workers/scripts/${script}/subdomain`, need: "workers" }, z.unknown()))) !== null;

/** Uploads the relay as the domain's Worker with its door and secret. */
export async function uploadRelay(cf: Cloudflare, accountId: string, script: string, inbound: string, secret: string): Promise<void> {
	const metadata = {
		main_module: MODULE,
		compatibility_date: RELAY_DATE,
		bindings: [
			{ type: "plain_text", name: "MAILVALET_INBOUND", text: inbound },
			{ type: "secret_text", name: "RELAY_SECRET", text: secret },
		],
	};
	const form = new FormData();
	form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
	form.append(MODULE, new Blob([RELAY_SCRIPT], { type: "application/javascript+module" }), MODULE);
	await cf({ method: "PUT", path: `/accounts/${accountId}/workers/scripts/${script}`, form, need: "workers" }, z.unknown());
}

/** Keeps the relay Worker off workers.dev: Email Routing is its only way in. */
export async function disableWorkersDev(cf: Cloudflare, accountId: string, script: string): Promise<void> {
	await cf({ method: "POST", path: `/accounts/${accountId}/workers/scripts/${script}/subdomain`, json: { enabled: false, previews_enabled: false }, need: "workers" }, z.unknown());
}

/** Turns Email Routing on for the zone: Cloudflare adds its MX and SPF records and locks them. */
export const enableRouting = async (cf: Cloudflare, zoneId: string, name: string): Promise<void> => {
	await cf({ method: "POST", path: `/zones/${zoneId}/email/routing/dns`, json: { name }, need: "zoneSettings" }, z.unknown());
};

/** Sends every address of the zone without a rule of its own to the relay Worker. */
export const sendAllTo = async (cf: Cloudflare, zoneId: string, script: string): Promise<void> => {
	const rule = { actions: [{ type: "worker", value: [script] }], matchers: [{ type: "all" }], enabled: true, name: "Mailvalet agent inboxes" };
	await cf({ method: "PUT", path: `/zones/${zoneId}/email/routing/rules/catch_all`, json: rule, need: "routingRules" }, z.unknown());
};
