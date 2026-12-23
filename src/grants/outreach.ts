// A mailbox's limits on outreach. Pure; what is said of them is outreach-said.ts, the record of who was reached src/mail/outreach.ts.
// Outreach is mail to someone who is not in a received mail it answers. What harms a sender's reputation is what the address sends,
// not which agent wrote it, so the limits are the mailbox's and every agent that sends from it shares them. A grant only sets how
// much of the day is its agent's (`send.outreachPerDay`, rules.ts).
import * as z from "zod";
import { matches, normalize, type Outgoing, PATTERNS, type Rules } from "./rules.ts";

/** The longest wait a limit can ask for, and how long the record of a contact is kept. */
export const OUTREACH_KEEP_DAYS = 90;
export const HOUR_SECONDS = 3600;

const DAYS = z.number().int().min(1).max(OUTREACH_KEEP_DAYS);

export const OUTREACH = z.strictObject({
	/** People reached in 24 hours, by all the mailbox's agents together: a mail to three counts three. 0: no outreach at all. */
	perDay: z.number().int().min(0).max(500).optional(),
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

/** When a contact was reached last, by what a limit waits for: the address, or its domain. */
export type Again = { who: string; at: number };
/**
 * What the record holds that bears on a send. `day`: when each contact of the last 24 hours was reached, oldest first; `mine`: those
 * the asking agent reached. `addresses`, `domains`: the send's people and domains reached inside the limits' days.
 */
export type Reached = { day: readonly number[]; mine: readonly number[]; addresses: readonly Again[]; domains: readonly Again[] };

/** How many more people an agent may reach now, under the counts of a day, an hour and its own share; null when none is set. */
export function roomOf(limits: Outreach, rules: Rules, { day, mine }: Pick<Reached, "day" | "mine">, now: number): number | null {
	const left = [
		[limits.perDay, day.length],
		[limits.perHour, inLastHour(day, now).length],
		[rules.send?.outreachPerDay, mine.length],
	].flatMap(([limit, taken = 0]) => (limit === undefined ? [] : [limit - taken]));
	return left.length === 0 ? null : Math.max(0, Math.min(...left));
}

export const inLastHour = (day: readonly number[], now: number): number[] => day.filter((at) => at > now - HOUR_SECONDS);
