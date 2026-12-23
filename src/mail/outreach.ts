// Who a mailbox's agents reached by outreach (`outreach` in migrations/0007_outreach.sql), for its limits (src/grants/outreach.ts).
// Addresses are kept as MACs under TOKEN_KEY, bound to the mailbox, and only while a limit counts past sends.
import { macKey, macOf } from "../core/crypto.ts";
import { DAY_SECONDS, type Env } from "../core/env.ts";
import { type Again, counts, HOUR_SECONDS, type Outreach, type Reached, roomOf } from "../grants/outreach.ts";
import { SHARED_DOMAINS } from "../grants/shared-domains.ts";
import type { GrantedMailbox } from "../grants/store.ts";

/** A person a send reaches, and the names the record knows them and their domain by. `domainKey` null: a public mail provider's. */
export type Contact = { address: string; addressKey: string; domainKey: string | null };

/** What a send takes from the mailbox's limits. `limits`, `stored`: the limits it was checked against, as read and as stored. */
export type Reach = { contacts: Contact[]; limits: Outreach; stored: string };

/** Replaces a mailbox's limits, for every agent that sends from it; false when the person has no such mailbox. */
export async function setOutreach(db: D1Database, userId: string, mailboxId: string, limits: Outreach): Promise<boolean> {
	return (await db.prepare("UPDATE mailbox SET outreach = ?3 WHERE id = ?1 AND user_id = ?2 RETURNING id").bind(mailboxId, userId, JSON.stringify(limits)).first()) !== null;
}

/** A mailbox's limits as stored; null when the person has no such mailbox. */
export const storedOutreach = (db: D1Database, userId: string, mailboxId: string): Promise<string | null> =>
	db.prepare("SELECT outreach FROM mailbox WHERE id = ?1 AND user_id = ?2").bind(mailboxId, userId).first<string>("outreach");

const domainOf = (address: string): string => address.slice(address.lastIndexOf("@") + 1);

/** The people a send reaches, named for the record; none while no limit counts past sends. */
export async function reachOf(env: Pick<Env, "TOKEN_KEY">, box: GrantedMailbox, strangers: readonly string[]): Promise<Reach> {
	const reach = { limits: box.outreach, stored: box.outreachStored };
	if (strangers.length === 0 || !counts(box.outreach, box.rules)) return { ...reach, contacts: [] };
	const key = await macKey(env.TOKEN_KEY, "outreach");
	const contacts = strangers.map(async (address): Promise<Contact> => {
		const domain = domainOf(address);
		const [addressKey, domainKey] = await Promise.all([macOf(key, `${box.id}\naddress\n${address}`), SHARED_DOMAINS.has(domain) ? null : macOf(key, `${box.id}\ndomain\n${domain}`)]);
		return { address, addressKey, domainKey };
	});
	return { ...reach, contacts: await Promise.all(contacts) };
}

/** The time a contact must be older than, for a limit in days; null, which no row is newer than, without the limit. */
export const since = (days: number | undefined, now: number): number | null => (days === undefined ? null : now - days * DAY_SECONDS);

/** The contacts of the last 24 hours, by any agent of the mailbox, oldest first. */
const lastDay = (db: D1Database, mailboxId: string, now: number): D1PreparedStatement =>
	db.prepare("SELECT at, client_id AS clientId FROM outreach WHERE mailbox_id = ?1 AND at > ?2 ORDER BY at").bind(mailboxId, now - DAY_SECONDS);

const dayOf = (rows: readonly { at: number; clientId: string }[], clientId: string): Pick<Reached, "day" | "mine"> => ({
	day: rows.map((row) => row.at),
	mine: rows.filter((row) => row.clientId === clientId).map((row) => row.at),
});

/** How many more people this agent may reach from the mailbox now; null while no limit counts them. */
export async function roomNow(db: D1Database, box: GrantedMailbox, clientId: string, now: number): Promise<number | null> {
	if (!counts(box.outreach, box.rules)) return null;
	const { results } = await lastDay(db, box.id, now).all<{ at: number; clientId: string }>();
	return roomOf(box.outreach, box.rules, dayOf(results, clientId), now);
}

/** People reached by outreach in the last 24 hours and in the last hour, for the panel. */
export type ReachedLately = { day: number; hour: number };

/** By mailbox id: how many people each reached lately. One that reached none is not among them. */
export async function reachedLately(db: D1Database, userId: string, now: number): Promise<Map<string, ReachedLately>> {
	const { results } = await db
		.prepare("SELECT o.mailbox_id AS id, count(*) AS day, sum(o.at > ?3) AS hour FROM outreach o JOIN mailbox m ON m.id = o.mailbox_id WHERE m.user_id = ?1 AND o.at > ?2 GROUP BY o.mailbox_id")
		.bind(userId, now - DAY_SECONDS, now - HOUR_SECONDS)
		.all<ReachedLately & { id: string }>();
	return new Map(results.map(({ id, ...lately }) => [id, lately]));
}
export const NONE_LATELY: ReachedLately = { day: 0, hour: 0 };

/** What the record holds that bears on a send to these people. */
export async function reachedOf(db: D1Database, box: GrantedMailbox, clientId: string, { contacts, limits }: Reach, now: number): Promise<Reached> {
	if (contacts.length === 0) return { day: [], mine: [], addresses: [], domains: [] };
	const lastOf = (column: "address_key" | "domain_key", keys: (string | null)[], days: number | undefined) =>
		db
			.prepare(`SELECT ${column} AS key, max(at) AS at FROM outreach WHERE mailbox_id = ?1 AND ${column} IN (SELECT value FROM json_each(?2)) AND at > ?3 GROUP BY ${column}`)
			.bind(box.id, JSON.stringify(keys.filter((key) => key !== null)), since(days, now));
	const [day, addresses, domains] = await db.batch<{ at: number; key: string; clientId: string }>([
		lastDay(db, box.id, now),
		lastOf("address_key", contacts.map((one) => one.addressKey), limits.addressDays),
		lastOf("domain_key", contacts.map((one) => one.domainKey), limits.domainDays),
	]);
	const again = (found: D1Result<{ at: number; key: string }> | undefined, nameOf: (key: string) => string | undefined): Again[] =>
		(found?.results ?? []).flatMap(({ key, at }) => {
			const who = nameOf(key);
			return who ? [{ who, at }] : [];
		});
	return {
		...dayOf(day?.results ?? [], clientId),
		addresses: again(addresses, (key) => contacts.find((one) => one.addressKey === key)?.address),
		domains: again(domains, (key) => contacts.filter((one) => one.domainKey === key).map((one) => domainOf(one.address))[0]),
	};
}
