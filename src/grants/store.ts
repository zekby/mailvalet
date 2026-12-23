// What each agent may do with the person's mailboxes (`grant` in migrations/0000_init.sql). The rules a grant carries: rules.ts.
import { maySignIn } from "../auth/allow.ts";
import { randomId } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { type Binding, bindingApart, HOLD_COLUMNS, HOLD_JOIN, type HoldEnv, mayHold } from "../domains/hold.ts";
import { type Held, heldInInbox } from "../gate/scope.ts";
import { type Mailbox, mailboxColumns } from "../mailboxes/store.ts";
import { type Outreach, outreachOf } from "./outreach.ts";
import { type Level, type Rules, rulesOf } from "./rules.ts";

export type Grant = { mailboxId: string; level: Level; rules: Rules; expiresAt: number | null };
/**
 * `revision`: changes whenever the grant does. `outreach`: the mailbox's limits on outreach, shared by its agents, and
 * `outreachStored`: their stored text, which a send must still find (src/mail/slots.ts).
 */
export type GrantedMailbox = Mailbox & { level: Level; rules: Rules; expiresAt: number | null; revision: string; outreach: Outreach; outreachStored: string };

/** The granted mailbox an agent names, by its id or its address. */
export function boxNamed(granted: readonly GrantedMailbox[], named: string): GrantedMailbox | null {
	const asked = named.trim();
	return granted.find((one) => one.id === asked) ?? granted.find((one) => one.address.toLowerCase() === asked.toLowerCase()) ?? null;
}

/** One grant on a mailbox the person owns: the insert reads the owner itself, so a mailbox of someone else grants nothing. */
const GRANT_UPSERT = `INSERT INTO "grant" (user_id, client_id, mailbox_id, level, rules, expires_at, created_at, revision)
	SELECT ?1, ?2, m.id, ?4, ?5, ?6, ?7, ?8 FROM mailbox m WHERE m.id = ?3 AND m.user_id = ?1
	ON CONFLICT (user_id, client_id, mailbox_id) DO UPDATE SET level = excluded.level, rules = excluded.rules, expires_at = excluded.expires_at, revision = excluded.revision`;
const REVISION_BYTES = 9;

/** A grant past its end time (`now` the bound parameter) opens nothing and shows nowhere, so it counts as no grant: it goes before any check for one. */
export const expiredGrant = (now: string): string => `expires_at IS NOT NULL AND expires_at <= ${now}`;

/** Ends the sign-in (refresh tokens, consent) of an OAuth agent that holds no grant. A key agent stays until the person removes it. */
const endSignIn = (db: D1Database, userId: string, clientId: string): D1PreparedStatement[] => {
	const none = `NOT EXISTS (SELECT 1 FROM "grant" WHERE user_id = ?1 AND client_id = ?2)`;
	return [
		db.prepare(`DELETE FROM oauthRefreshToken WHERE "userId" = ?1 AND "clientId" = ?2 AND ${none}`).bind(userId, clientId),
		db.prepare(`DELETE FROM oauthAccessToken WHERE "userId" = ?1 AND "clientId" = ?2 AND ${none}`).bind(userId, clientId),
		db.prepare(`DELETE FROM oauthConsent WHERE "userId" = ?1 AND "clientId" = ?2 AND ${none}`).bind(userId, clientId),
	];
};

/**
 * The last statements of every grant change's batch: the agent's grants past their end time go, then an OAuth agent left with no
 * grant loses its sign-in, so an agent with nothing granted cannot keep a token.
 */
const signInSweep = (db: D1Database, userId: string, clientId: string, now: number): D1PreparedStatement[] => [
	db.prepare(`DELETE FROM "grant" WHERE user_id = ?1 AND client_id = ?2 AND ${expiredGrant("?3")}`).bind(userId, clientId, now),
	...endSignIn(db, userId, clientId),
];

/** Ends the sign-in of an OAuth agent that holds no live grant; nothing happens while it holds one. */
export async function endEmptySignIn(db: D1Database, userId: string, clientId: string, now: number): Promise<void> {
	await db.batch(signInSweep(db, userId, clientId, now));
}

const upsert = (db: D1Database, userId: string, clientId: string, grant: Grant, now: number): D1PreparedStatement =>
	db.prepare(GRANT_UPSERT).bind(userId, clientId, grant.mailboxId, grant.level, JSON.stringify(grant.rules), grant.expiresAt, now, randomId(REVISION_BYTES));

/** Makes one agent's grants exactly `grants`, in one batch: kept and new ones land before the dropped ones go. */
export async function setGrants(db: D1Database, userId: string, clientId: string, grants: Grant[], now: number): Promise<void> {
	await db.batch([
		...grants.map((grant) => upsert(db, userId, clientId, grant, now)),
		db.prepare(`DELETE FROM "grant" WHERE user_id = ?1 AND client_id = ?2 AND mailbox_id NOT IN (SELECT value FROM json_each(?3))`).bind(userId, clientId, JSON.stringify(grants.map((grant) => grant.mailboxId))),
		...signInSweep(db, userId, clientId, now),
	]);
}

type Row = Mailbox & Binding & { level: Level; rulesJson: string; expiresAt: number | null; revision: string; owner: string; outreachStored: string };

/**
 * What a grant opens now: its own level and rules on a connected mailbox; on an agent inbox, held inside it (src/gate/scope.ts),
 * and nothing while its binding holds nothing (src/domains/hold.ts).
 */
export function heldNow(env: HoldEnv, box: Pick<Mailbox, "userId" | "viaId" | "address" | "folderId">, binding: Binding, held: Held): Held | null {
	if (!box.viaId) return held;
	const hold = mayHold(env, box, binding);
	return hold ? heldInInbox(held, box, hold) : null;
}

/**
 * The agent's mailboxes with what each grant opens now: what every decision about an agent reads (a call, a send that waited, an
 * event, a file link). Not read: a grant past its end time, a grant whose stored rules or whose mailbox's limits do not fit (it
 * opens nothing until the person saves them again), every grant of a person whose address left SIGN_IN_ALLOW, and a grant on an
 * agent inbox whose domain no longer holds it. A grant on an agent inbox is held inside it (src/gate/scope.ts).
 */
export async function grantedMailboxes(env: Pick<Env, "DB" | "SIGN_IN_ALLOW"> & HoldEnv, userId: string, clientId: string, now: number): Promise<GrantedMailbox[]> {
	const { results } = await env.DB
		.prepare(
			`SELECT ${mailboxColumns("m")}, g.level, g.rules AS rulesJson, g.expires_at AS expiresAt, coalesce(g.revision, '') AS revision, u.email AS owner,
				(SELECT outreach FROM mailbox WHERE id = m.id) AS outreachStored, ${HOLD_COLUMNS}
			 FROM "grant" g JOIN mailbox_seen m ON m.id = g.mailbox_id JOIN "user" u ON u.id = m.user_id ${HOLD_JOIN("m")}
			 WHERE g.user_id = ?1 AND g.client_id = ?2 AND m.user_id = ?1 AND (g.expires_at IS NULL OR g.expires_at > ?3) ORDER BY m.address`,
		)
		.bind(userId, clientId, now)
		.all<Row>();
	return results.flatMap((stored) => {
		const [{ rulesJson, owner, ...row }, binding] = bindingApart(stored);
		const rules = rulesOf(rulesJson);
		const outreach = outreachOf(row.outreachStored);
		if (!rules || !outreach || !maySignIn(env, owner)) return [];
		const held = heldNow(env, row, binding, { level: row.level, rules });
		return held ? [{ ...row, ...held, outreach }] : [];
	});
}

export type Agent = { clientId: string; name: string; keyed: boolean };

/** One row for each agent of person ?1: `clientId`, `name`, `keyed`. The panel's list reads it too (src/panel/queries/agents.ts). */
export const AGENT_ROWS = `SELECT a.clientId, coalesce(o.name, 'An agent') AS name, max(a.keyed) AS keyed FROM (
	SELECT "clientId" AS clientId, 0 AS keyed FROM oauthConsent WHERE "userId" = ?1
	UNION ALL SELECT client_id, 1 FROM agent_key WHERE user_id = ?1
	UNION ALL SELECT client_id, 0 FROM "grant" WHERE user_id = ?1
) a LEFT JOIN oauthClient o ON o."clientId" = a.clientId GROUP BY a.clientId`;

/** The agents the person let in: each OAuth client they consented to, and each key agent they made. */
export async function agentsOf(db: D1Database, userId: string): Promise<Agent[]> {
	const { results } = await db
		.prepare(`${AGENT_ROWS} ORDER BY name, a.clientId`)
		.bind(userId)
		.all<{ clientId: string; name: string; keyed: number }>();
	return results.map((row) => ({ clientId: row.clientId, name: row.name, keyed: row.keyed === 1 }));
}

/** Whether the person ever let this agent in; grants are changed only of such an agent. A manager (src/manage/) is never one. */
export async function knownAgent(db: D1Database, userId: string, clientId: string): Promise<boolean> {
	return (await agentsOf(db, userId)).some((agent) => agent.clientId === clientId);
}

/**
 * Sets, changes or (`null`) takes back one mailbox of an agent the person already let in. One batch, so an OAuth agent left with
 * no mailbox loses its sign-in in the same step. False when this person never let that agent in.
 */
export async function changeGrant(db: D1Database, userId: string, clientId: string, mailboxId: string, grant: Omit<Grant, "mailboxId"> | null, now: number): Promise<boolean> {
	if (!(await knownAgent(db, userId, clientId))) return false;
	const change = grant
		? upsert(db, userId, clientId, { mailboxId, ...grant }, now)
		: db.prepare(`DELETE FROM "grant" WHERE user_id = ?1 AND client_id = ?2 AND mailbox_id = ?3`).bind(userId, clientId, mailboxId);
	await db.batch([change, ...signInSweep(db, userId, clientId, now)]);
	return true;
}

/** Takes the agent away: its grants, waiting sends, record of drafts, key (with the row that held its name) and sign-in. */
export async function removeAgent(db: D1Database, userId: string, clientId: string): Promise<void> {
	await db.batch([
		db.prepare(`DELETE FROM "grant" WHERE user_id = ?1 AND client_id = ?2`).bind(userId, clientId),
		db.prepare("DELETE FROM ask WHERE user_id = ?1 AND client_id = ?2 AND state = 'waiting'").bind(userId, clientId),
		db.prepare("DELETE FROM draft WHERE user_id = ?1 AND client_id = ?2").bind(userId, clientId),
		db.prepare("DELETE FROM agent_key WHERE user_id = ?1 AND client_id = ?2").bind(userId, clientId),
		db.prepare(`DELETE FROM oauthClient WHERE "clientId" = ?2 AND "userId" = ?1 AND disabled = 1`).bind(userId, clientId),
		...endSignIn(db, userId, clientId),
	]);
}

/** After a mailbox is removed: ends the sign-in of every OAuth agent it left with no live grant. */
export async function sweepAgents(db: D1Database, userId: string, now: number): Promise<void> {
	const none = `"clientId" NOT IN (SELECT client_id FROM "grant" WHERE user_id = ?1)`;
	await db.batch([
		db.prepare(`DELETE FROM "grant" WHERE user_id = ?1 AND ${expiredGrant("?2")}`).bind(userId, now),
		db.prepare(`DELETE FROM oauthRefreshToken WHERE "userId" = ?1 AND ${none}`).bind(userId),
		db.prepare(`DELETE FROM oauthAccessToken WHERE "userId" = ?1 AND ${none}`).bind(userId),
		db.prepare(`DELETE FROM oauthConsent WHERE "userId" = ?1 AND ${none}`).bind(userId),
	]);
}
