// What a mailbox's limits on outreach (outreach.ts) say: to an agent before it writes, and why a mail is past them. Pure.
import { DAY_SECONDS, iso } from "../core/env.ts";
import { Said } from "../core/said.ts";
import { type Again, HOUR_SECONDS, inLastHour, type Outreach, type Reached } from "./outreach.ts";
import { PANEL, type Rules } from "./rules.ts";

/**
 * The limits in words for an agent (list_mailboxes), with the people it may still reach now (`room`); null when none is set. That
 * the person listed people as known is told, not whom.
 */
export function outreachLine(limits: Outreach, share: number | undefined, room: number | null): string | null {
	const known = limits.known ? " Mail to the people the person listed as known is never outreach." : "";
	if (limits.perDay === 0 || share === 0) return `${WHAT} This agent may send none.${known}`;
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
	return `${WHAT} At most: ${said.join("; ")}.${room === null ? "" : ` Room now: ${people(room)}.`}${known}`;
}

const WHAT = "Outreach is mail to people who are not in a received mail it answers.";
const people = (n: number): string => (n === 1 ? "1 person" : `${n} people`);
const days = (n: number): string => (n === 1 ? "1 day" : `${n} days`);
const links = (n: number): string => (n === 1 ? "1 link" : `${n} links`);

/** Why a mail to people it is outreach to may not go at all: the mailbox, or this agent, sends none. */
export function noneRefusal(limits: Outreach, rules: Rules, strangers: number): Said | null {
	const whose = limits.perDay === 0 ? "This mailbox sends" : rules.send?.outreachPerDay === 0 ? "This agent may send" : null;
	if (strangers === 0 || !whose) return null;
	return new Said(`${whose} no outreach. ${WHAT} Write the draft again as an answer, with \`reply_to\`, to the people in that mail. ${PANEL}`, null, "outreach_cap");
}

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
	const waits = [
		repeated(limits.addressDays, reached.addresses, "address"),
		repeated(limits.domainDays, reached.domains, "domain"),
		full(rules.send?.outreachPerDay, reached.mine, strangers, DAY_SECONDS, "This agent"),
		full(limits.perDay, reached.day, strangers, DAY_SECONDS, "This mailbox's agents together"),
		full(limits.perHour, inLastHour(reached.day, now), strangers, HOUR_SECONDS, "This mailbox's agents together"),
	];
	return waits.reduce((longest, one) => (one && (!longest || one.until > longest.until) ? one : longest), null)?.said ?? null;
}
