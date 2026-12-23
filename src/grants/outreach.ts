// A mailbox's limits on outreach, and why a mail is past them. Pure; the record of who was reached is src/mail/outreach.ts.
// Outreach is mail to someone who is not in a received mail it answers. What harms a sender's reputation is what the address sends,
// not which agent wrote it, so the limits are the mailbox's and every agent that sends from it shares them. A grant only sets how
// much of the day is its agent's (`send.outreachPerDay`, rules.ts).
import * as z from "zod";
import { DAY_SECONDS, iso } from "../core/env.ts";
import { Said } from "../core/said.ts";
import { matches, normalize, type Outgoing, PANEL, PATTERNS, type Rules } from "./rules.ts";

/** The longest wait a limit can ask for, and how long the record of a contact is kept. */
export const OUTREACH_KEEP_DAYS = 90;
const HOUR_SECONDS = 3600;

const DAYS = z.number().int().min(1).max(OUTREACH_KEEP_DAYS);

export const OUTREACH = z.strictObject({
	/** People reached in 24 hours, by all the mailbox's agents together: a mail to three counts three. */
	perDay: z.number().int().min(1).max(500).optional(),
	/** The same in one hour. */
	perHour: z.number().int().min(1).max(500).optional(),
	/** People one mail reaches, in To, Cc and Bcc together. */
	perMail: z.number().int().min(1).max(50).optional(),
	/** Days before outreach may reach the same address again. */
	addressDays: DAYS.optional(),
	/** Days before outreach may reach the same domain again. Public mail providers (shared-domains.ts) are left out. */
	domainDays: DAYS.optional(),
	/** Different web links in one mail. */
	links: z.number().int().min(0).max(50).optional(),
	/** People who are never outreach, such as colleagues. */
	known: PATTERNS.optional(),
});
export type Outreach = z.infer<typeof OUTREACH>;

/** Stored limits as the gate reads them; null for text that does not fit, and then no grant opens the mailbox (src/grants/store.ts). */
export function outreachOf(json: string): Outreach | null {
	try {
		const parsed = OUTREACH.safeParse(JSON.parse(json));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

/** Whether new limits let a mail go that the old ones keep back. `before` null: limits that do not fit, which let none go. */
export function loosens(before: Outreach | null, after: Outreach): boolean {
	if (!before) return true;
	const more = (["perDay", "perHour", "perMail", "links"] as const).some((limit) => (after[limit] ?? Infinity) > (before[limit] ?? Infinity));
	const sooner = (["addressDays", "domainDays"] as const).some((limit) => (after[limit] ?? 0) < (before[limit] ?? 0));
	return more || sooner || (after.known ?? []).some((pattern) => !before.known?.includes(pattern));
}

/** Whether a limit counts past sends, so the people a send reaches are recorded. */
export const counts = (limits: Outreach, rules: Rules): boolean =>
	[limits.perDay, limits.perHour, limits.addressDays, limits.domainDays, rules.send?.outreachPerDay].some((limit) => limit !== undefined);

/** The recipients a mail is outreach to, each once. `own`: the mailbox's addresses. */
export function strangersOf(out: Outgoing, own: readonly string[], limits: Outreach): string[] {
	const met = new Set([out.from, ...own, ...(out.answered?.received ? out.answered.people : [])].map(normalize));
	return [...new Set(out.recipients.map(normalize))].filter((address) => !met.has(address) && !matches(limits.known ?? [], address));
}

/** The limits in words for an agent (list_mailboxes); null when none is set. Whom the person listed as known is not told. */
export function outreachLine(limits: Outreach, share: number | undefined): string | null {
	const said = [
		share === undefined ? null : `${people(share)} in 24 hours for this agent`,
		limits.perDay === undefined ? null : `${people(limits.perDay)} in 24 hours for all agents of this mailbox together`,
		limits.perHour === undefined ? null : `${people(limits.perHour)} in one hour for all together`,
		limits.perMail === undefined ? null : `${people(limits.perMail)} on one mail`,
		limits.addressDays === undefined ? null : `the same address once in ${days(limits.addressDays)}`,
		limits.domainDays === undefined ? null : `the same domain once in ${days(limits.domainDays)}, public mail providers aside`,
		limits.links === undefined ? null : links(limits.links),
	].filter((one) => one !== null);
	if (said.length === 0) return null;
	return `${WHAT} At most: ${said.join("; ")}.${limits.known ? " Mail to the people the person listed as known is never outreach." : ""}`;
}

const WHAT = "Outreach is mail to people who are not in a received mail it answers.";
const people = (n: number): string => (n === 1 ? "1 person" : `${n} people`);
const days = (n: number): string => (n === 1 ? "1 day" : `${n} days`);
const links = (n: number): string => (n === 1 ? "1 link" : `${n} links`);

/** Why the mail itself is past the limits, whoever was reached before. `linked`: its links, null when the mail is too long to count them all. */
export function mailRefusal(limits: Outreach, strangers: number, linked: number | null): Said | null {
	if (strangers === 0) return null;
	if (limits.perMail !== undefined && strangers > limits.perMail)
		return new Said(`One outreach mail from this mailbox may reach ${people(limits.perMail)}, and this draft reaches ${strangers}. ${WHAT} Write it again with draft_mail to fewer. ${PANEL}`, null, "outreach_people");
	if (limits.links === undefined) return null;
	if (linked === null) return new Said("This draft is too long to count its links, and outreach from this mailbox has a link limit. Write it again shorter with draft_mail.", null, "outreach_links");
	if (linked > limits.links)
		return new Said(`An outreach mail from this mailbox may hold ${links(limits.links)}, and this draft holds ${linked}. ${WHAT} Write it again with fewer links with draft_mail. ${PANEL}`, null, "outreach_links");
	return null;
}

/** When a contact was reached last, by what a limit waits for: the address, or its domain. */
export type Again = { who: string; at: number };
/**
 * What the record holds that bears on a send. `day`: when each contact of the last 24 hours was reached, oldest first; `mine`: those
 * the asking agent reached. `addresses`, `domains`: the send's people and domains reached inside the limits' days.
 */
export type Reached = { day: readonly number[]; mine: readonly number[]; addresses: readonly Again[]; domains: readonly Again[] };

/** A limit that keeps a send back, and when it lets it go: never, when `until` is Infinity. */
type Wait = { until: number; said: Said };

/** Why `more` people do not fit under `limit` in `seconds`; null when they do. */
function full(limit: number | undefined, taken: readonly number[], more: number, seconds: number, whose: string): Wait | null {
	if (limit === undefined || taken.length + more <= limit) return null;
	const span = seconds === DAY_SECONDS ? "24 hours" : "one hour";
	const said = `${whose} may reach ${people(limit)} by outreach in ${span}.`;
	if (more > limit) return { until: Infinity, said: new Said(`${said} This draft alone reaches ${more}. ${WHAT} Write it again with draft_mail to fewer. ${PANEL}`, null, "outreach_cap") };
	const until = (taken[taken.length + more - limit - 1] ?? 0) + seconds;
	return { until, said: new Said(`${said} There is room for this draft from ${iso(until)}. ${WHAT} ${PANEL}`, null, "outreach_cap") };
}

/** Why people reached again too soon keep a send back; null when there are none. They are named in the part nothing keeps. */
function repeated(forDays: number | undefined, again: readonly Again[], what: "address" | "domain"): Wait | null {
	if (forDays === undefined || again.length === 0) return null;
	const free = again.map((one) => ({ who: one.who, at: one.at + forDays * DAY_SECONDS }));
	const said = `Outreach from this mailbox may reach the same ${what} once in ${days(forDays)}; an answer to a mail they wrote may go any time. Leave them out or wait. ${PANEL}`;
	return { until: Math.max(...free.map((one) => one.at)), said: new Said(said, `Reached before: ${free.map((one) => `${one.who} (free from ${iso(one.at)})`).join(", ")}.`, "outreach_repeat") };
}

/** Why the people reached before keep this send back; null when they do not. Of several limits, the one that does so longest tells when. */
export function reachedRefusal(limits: Outreach, rules: Rules, strangers: number, reached: Reached, now: number): Said | null {
	if (strangers === 0) return null;
	const hour = reached.day.filter((at) => at > now - HOUR_SECONDS);
	const waits = [
		repeated(limits.addressDays, reached.addresses, "address"),
		repeated(limits.domainDays, reached.domains, "domain"),
		full(rules.send?.outreachPerDay, reached.mine, strangers, DAY_SECONDS, "This agent"),
		full(limits.perDay, reached.day, strangers, DAY_SECONDS, "This mailbox's agents together"),
		full(limits.perHour, hour, strangers, HOUR_SECONDS, "This mailbox's agents together"),
	];
	return waits.reduce((longest, one) => (one && (!longest || one.until > longest.until) ? one : longest), null)?.said ?? null;
}
