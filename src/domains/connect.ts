// Links that take the person to where a domain's records are set (POST /domains/:id/connect). Domain Connect, the open standard
// many DNS hosts follow: the `_domainconnect` TXT record of the registrable domain names the host's API, whose settings name the
// host and its DNS panel. And, for a `resend` domain, Resend's own link that sets its records at a DNS host it knows. What a host
// answers is read through a schema, bounded, over https only; the answers are told, never kept.
import { parse } from "tldts-icann";
import * as z from "zod";
import { jsonWithin } from "../core/bounded.ts";
import { FOUND, lookup, txtOf } from "../core/dns.ts";
import type { Env } from "../core/env.ts";
import { openProvider } from "./config.ts";
import { domainName } from "./names.ts";
import { ProviderError, resendLinks } from "./resend.ts";
import { ownedDomain } from "./setup.ts";

export type ConnectLink = { by: "resend" | "domain_connect"; purpose: "mail" | "tracking" | "dns"; url: string };
/** `dnsHost`: the DNS host's name, as it or Resend gives it. */
export type Connect = { dnsHost: string | null; links: ConnectLink[] };

const LABEL = "_domainconnect";
/** The API a DNS host publishes in the record: its host name and an optional path. */
const API = /^([A-Za-z0-9.-]{4,253})(\/[A-Za-z0-9._~/-]{0,200})?$/;
const SETTINGS_BYTES = 65_536;
const SETTINGS_MS = 8_000;
const NAME_MAX = 80;
const HTTPS = z.url({ protocol: /^https$/ }).max(2000);
const SETTINGS = z.object({ providerName: z.string().max(200).optional(), providerDisplayName: z.string().max(200).optional(), urlControlPanel: z.string().max(2000).optional() });

const nameOf = (text: string | undefined): string | null => text?.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, NAME_MAX) || null;

/** Domain Connect's settings for the registrable domain: the DNS host's name and a link to its panel for the domain. */
async function domainConnect(name: string): Promise<Connect> {
	const none: Connect = { dnsHost: null, links: [] };
	const apex = parse(name).domain ?? name;
	const txt = await lookup(`${LABEL}.${apex}`, "TXT");
	const [, named, path = ""] = API.exec(txt?.status === FOUND && txt.data[0] ? txtOf(txt.data[0]).trim() : "") ?? [];
	const host = named ? domainName(named) : null;
	if (!host) return none;
	const answer = await fetch(`https://${host}${path}/v2/${apex}/settings`, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(SETTINGS_MS) }).catch(() => null);
	const settings = SETTINGS.safeParse(answer?.ok ? await jsonWithin(answer, SETTINGS_BYTES) : null);
	if (!settings.success) return none;
	const panel = HTTPS.safeParse(settings.data.urlControlPanel?.replaceAll("%domain%", apex));
	return { dnsHost: nameOf(settings.data.providerDisplayName ?? settings.data.providerName), links: panel.success ? [{ by: "domain_connect", purpose: "dns", url: panel.data }] : [] };
}

/** The links for one of the person's domains; null for no such domain. */
export async function connectOf(env: Pick<Env, "DB" | "TOKEN_KEY">, userId: string, id: string): Promise<Connect | null> {
	const row = await ownedDomain(env.DB, userId, id);
	if (!row) return null;
	const config = await openProvider(env, row.id, row.sealed);
	const resend =
		config?.kind === "resend"
			? await resendLinks(config.key, config.domainId).catch((error: unknown) => {
					if (error instanceof ProviderError) return null;
					throw error;
				})
			: null;
	const found = await domainConnect(row.name);
	const links: ConnectLink[] = [...(resend?.links ?? []).map((link): ConnectLink => ({ by: "resend", ...link })), ...found.links];
	return { dnsHost: resend?.dnsHost ?? found.dnsHost, links };
}
