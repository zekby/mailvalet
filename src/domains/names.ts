// Which domains agent inboxes may be on, and the limits of each kind. Pure: making an inbox, delivery, every agent call and every
// inbox send read these.
import { parse } from "tldts-icann";
import type { Env } from "../core/env.ts";
import { normalize } from "../grants/rules.ts";

/**
 * How a person's own domain gets its mail and sends it. `cloudflare`: Email Routing and Email Sending of this copy's own
 * Cloudflare account, so the domain's zone is on that account. Other ways join this list; the row keeps the name.
 */
export const DOMAIN_PROVIDERS = ["cloudflare"] as const;
export type DomainProvider = (typeof DOMAIN_PROVIDERS)[number];

/** Own domains one person may add, proven or not. */
export const DOMAINS_MAX = 10;
/** Inboxes one person may hold on all shared domains together. */
export const SHARED_INBOXES_MAX = 5;
/** Recipients one person's shared inboxes may write to in 24 hours, all together. Each such mail answers one sender. */
export const SHARED_RECIPIENTS_A_DAY = 20;
/** Recipients one mail from an inbox on an own domain may have: To, Cc and Bcc together. */
export const OWN_RECIPIENTS_MAX = 10;

/**
 * Local parts no one takes on a shared domain: the role addresses of RFC 2142 and names that would read as the copy itself.
 * On an own domain they are the person's to use.
 */
export const RESERVED_LOCAL = new Set([
	"abuse",
	"admin",
	"administrator",
	"billing",
	"dmarc",
	"help",
	"hostmaster",
	"info",
	"mailer-daemon",
	"mailvalet",
	"no-reply",
	"noc",
	"noreply",
	"postmaster",
	"root",
	"security",
	"support",
	"webmaster",
	"www",
]);

const NAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** A domain name as an inbox may be on: a registrable ICANN domain, or a name under one, lowercased. Null for anything else. */
export function domainName(text: string): string | null {
	const name = text.trim().toLowerCase().replace(/\.$/, "");
	if (!NAME.test(name)) return null;
	const parsed = parse(name);
	return parsed.isIcann && !parsed.isIp && parsed.domain ? name : null;
}

/** The shared domains of INBOX_DOMAINS, sorted. An entry that is not a domain name is left out. */
export function sharedDomains(env: Pick<Env, "INBOX_DOMAINS">): string[] {
	return [...new Set((env.INBOX_DOMAINS ?? "").split(",").flatMap((entry) => domainName(entry) ?? []))].sort();
}

/** Whether `name` is a shared domain or a name under one: the copy's, never a person's own. */
export const underShared = (shared: readonly string[], name: string): boolean => shared.some((one) => name === one || name.endsWith(`.${one}`));

/** The domain of an address, lowercased. */
export const domainOf = (address: string): string => normalize(address).slice(normalize(address).lastIndexOf("@") + 1);

/** The local part of an address, lowercased. */
export const localOf = (address: string): string => normalize(address).slice(0, normalize(address).lastIndexOf("@"));

/** Whether new domains and inboxes may be made (INBOX_PROVISIONING). */
export const provisioningOn = (env: Pick<Env, "INBOX_PROVISIONING">): boolean => env.INBOX_PROVISIONING !== "off";

/** Whether agent inboxes send at all on this copy: MAIL_OUT bound, and INBOX_SENDING not off. */
export const inboxSending = (env: Pick<Env, "MAIL_OUT" | "INBOX_SENDING">): boolean => env.MAIL_OUT !== undefined && env.INBOX_SENDING !== "off";
