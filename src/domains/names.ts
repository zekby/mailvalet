// Which domains agent inboxes may be on, and the limits of each kind. Pure: making an inbox, delivery, every agent call and every
// inbox send read these.
import { parse } from "tldts-icann";
import type { Env } from "../core/env.ts";
import { normalize } from "../grants/rules.ts";

/**
 * How a person's own domain gets its mail (README.md, Providers). `none`: not chosen yet, as every new domain starts; no one sets
 * it. `cloudflare`: Email Routing of this copy's own Cloudflare account, offered only with INBOX_COPY_ROUTING on. `relay`: the
 * person's own Cloudflare account, through the relay Worker (deploy/cloudflare-email-relay/). `resend`: the person's own Resend
 * account. `mta`: this copy's own MTA, only when INBOX_MX and GATE_HOOK_KEY are set.
 */
export const DOMAIN_PROVIDERS = ["none", "cloudflare", "relay", "resend", "mta"] as const;
export type DomainProvider = (typeof DOMAIN_PROVIDERS)[number];
/** A provider a person may choose: every one but `none`. */
export type ChosenProvider = Exclude<DomainProvider, "none">;
/**
 * How an own domain's inboxes send (src/gate/carriers/). `cloudflare`: this copy's MAIL_OUT, for a `cloudflare` domain only.
 * `smtp`, `resend`: the person's own SMTP login or Resend key.
 */
export const CARRIERS = ["cloudflare", "smtp", "resend"] as const;
export type CarrierKind = (typeof CARRIERS)[number];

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

/** The registrable domain `name` is under, itself when it is one: example.co.uk for agents.example.co.uk. Null for anything else. */
export const apexOf = (name: string): string | null => parse(name).domain ?? null;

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

/** Whether agent inboxes send at all on this copy: INBOX_SENDING not off. */
export const inboxSending = (env: Pick<Env, "INBOX_SENDING">): boolean => env.INBOX_SENDING !== "off";

/** Whether this copy's own Cloudflare sending is there: MAIL_OUT bound and INBOX_SENDING not off. Shared domains send only so. */
export const copySending = (env: Pick<Env, "MAIL_OUT" | "INBOX_SENDING">): boolean => env.MAIL_OUT !== undefined && inboxSending(env);

/** The mail exchangers of this copy's own MTA (INBOX_MX), lowercased. An entry that is not a host name is left out. */
export function mtaHosts(env: Pick<Env, "INBOX_MX">): string[] {
	return [...new Set((env.INBOX_MX ?? "").split(",").flatMap((entry) => domainName(entry) ?? []))];
}

/** Whether the `mta` provider and its hook are on: INBOX_MX names a host, and GATE_HOOK_KEY is set. */
export const mtaOn = (env: Pick<Env, "INBOX_MX" | "GATE_HOOK_KEY">): boolean => mtaHosts(env).length > 0 && Boolean(env.GATE_HOOK_KEY);

/**
 * Whether this copy offers its own Cloudflare Email Routing to own domains, and the MAIL_OUT carrier with it: INBOX_COPY_ROUTING on.
 * Off, a domain already on it keeps it.
 */
export const copyRouting = (env: Pick<Env, "INBOX_COPY_ROUTING">): boolean => env.INBOX_COPY_ROUTING === "on";

/** The providers a domain may take on this copy. */
export const providersOn = (env: Pick<Env, "INBOX_MX" | "GATE_HOOK_KEY" | "INBOX_COPY_ROUTING">): ChosenProvider[] =>
	DOMAIN_PROVIDERS.filter((one): one is ChosenProvider => one !== "none" && (one !== "cloudflare" || copyRouting(env)) && (one !== "mta" || mtaOn(env)));

/** The carriers a domain may be offered on this copy. */
export const carriersOn = (env: Pick<Env, "INBOX_COPY_ROUTING">): CarrierKind[] => CARRIERS.filter((one) => one !== "cloudflare" || copyRouting(env));
