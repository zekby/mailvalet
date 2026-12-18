// One agent's page: what it did in the kept days, and the mailboxes it has access to, a page at a time.
import { ACTIVITY_DAYS, SENT } from "../../mcp/activity.ts";
import type { Env } from "../../core/env.ts";
import { type Level, type Rules, rulesOf } from "../../grants/rules.ts";
import { AGENT_ROWS, heldNow } from "../../grants/store.ts";
import { lastDays, type Zone } from "./days.ts";
import { serverOf } from "./mailboxes.ts";
import { paged } from "./paging.ts";

export const GRANTS_PAGE = 10;

export type AgentName = {
	clientId: string;
	name: string;
	/** It signs in with a key the panel made, not through its own sign-in page. */
	keyed: boolean;
	/** The mailboxes it has access to now. */
	mailboxes: number;
};
export type AgentSeen = AgentName & {
	lastCallAt: number | null;
	/** Its calls of the person's today. */
	today: number;
	/** The person's days the three counts below cover, today included. */
	days: number;
	calls: number;
	/** Mails that left a mailbox. */
	sent: number;
	refused: number;
};

const LIVE = "(expires_at IS NULL OR expires_at > ?3)";

/** The agent, when this person let it in. */
export async function agentNamed(db: D1Database, userId: string, clientId: string, now: number): Promise<AgentName | null> {
	const agent = await db
		.prepare(`WITH agent AS (${AGENT_ROWS}) SELECT clientId, name, keyed, (SELECT count(*) FROM "grant" WHERE user_id = ?1 AND client_id = ?2 AND ${LIVE}) AS mailboxes FROM agent WHERE clientId = ?2`)
		.bind(userId, clientId, now)
		.first<Omit<AgentName, "keyed"> & { keyed: number }>();
	return agent ? { ...agent, keyed: agent.keyed === 1 } : null;
}

type Called = { lastCallAt: number | null; today: number | null; calls: number | null; sent: number | null; refused: number | null };

/** The agent with its counts; null when this person never let it in. */
export async function agentSeen(db: D1Database, userId: string, clientId: string, now: number, zone: Zone): Promise<AgentSeen | null> {
	const days = lastDays(now, zone, ACTIVITY_DAYS);
	const [agent, called] = await Promise.all([
		agentNamed(db, userId, clientId, now),
		db
			.prepare(`SELECT max(at) AS lastCallAt, sum(at >= ?3) AS today, sum(at >= ?4) AS calls, sum(at >= ?4 AND ${SENT}) AS sent, sum(at >= ?4 AND outcome = 'refused') AS refused FROM activity WHERE user_id = ?1 AND client_id = ?2`)
			.bind(userId, clientId, days.today, days.first)
			.first<Called>(),
	]);
	if (!agent) return null;
	return { ...agent, lastCallAt: called?.lastCallAt ?? null, today: called?.today ?? 0, days: ACTIVITY_DAYS, calls: called?.calls ?? 0, sent: called?.sent ?? 0, refused: called?.refused ?? 0 };
}

export type GrantView = { mailboxId: string; level: Level; rules: Rules; expiresAt: number | null };
/**
 * A grant with the mailbox it opens. `problem` `rules`: the stored rules do not fit, so the access opens nothing until the person
 * saves it again; `reconnect`: the mailbox needs its password. `effective`: the level it opens now, which on an agent inbox may be
 * lower than `level` (src/gate/scope.ts: `draft` at most without a carrier, nothing while its domain is not the person's); null:
 * it opens nothing.
 */
export type GrantRow = GrantView & { address: string; server: string; problem: "reconnect" | "rules" | null; effective: Level | null };

type Stored = Omit<GrantRow, "rules" | "problem" | "server" | "effective"> & { rulesJson: string; error: string | null; sessionUrl: string; viaId: string | null; folderId: string | null };

/** What decides a grant's `effective` level: the copy's inbox settings and the person's sign-in address. */
export type Scope = { env: Pick<Env, "GATE_DOMAINS" | "MAIL_OUT">; owner: string };

// ?1 the person, ?2 the agent, ?3 now, ?4 the search ('' for none). A grant past its end time is not read.
const HELD = `FROM "grant" g JOIN mailbox_seen m ON m.id = g.mailbox_id
	WHERE g.user_id = ?1 AND g.client_id = ?2 AND m.user_id = ?1 AND (g.expires_at IS NULL OR g.expires_at > ?3) AND (?4 = '' OR instr(lower(m.address), lower(?4)) > 0)`;

/** One page of the mailboxes the agent has access to, by address, and how many fit the search. `page`: the one answered, the last when the one asked for is past the end. */
export async function grantsPage(db: D1Database, userId: string, clientId: string, q: string, page: number, now: number, scope: Scope): Promise<{ rows: GrantRow[]; total: number; page: number }> {
	const bound = [userId, clientId, now, q];
	const total = db
		.prepare(`SELECT count(*) AS n ${HELD}`)
		.bind(...bound)
		.first<number>("n")
		.then((n) => n ?? 0);
	const held = await paged(
		page,
		GRANTS_PAGE,
		total,
		async (offset) =>
			(
				await db
					.prepare(
						`SELECT m.id AS mailboxId, m.address, m.session_url AS sessionUrl, m.error, m.via_id AS viaId, m.folder_id AS folderId, g.level, g.rules AS rulesJson, g.expires_at AS expiresAt ${HELD} ORDER BY m.address COLLATE NOCASE, m.id LIMIT ?5 OFFSET ?6`,
					)
					.bind(...bound, GRANTS_PAGE, offset)
					.all<Stored>()
			).results,
	);
	const rows = held.rows.map(({ rulesJson, error, sessionUrl, viaId, folderId, ...row }): GrantRow => {
		const rules = rulesOf(rulesJson);
		const opens = rules ? heldNow(scope.env, scope.owner, { viaId, address: row.address, folderId }, { level: row.level, rules }) : null;
		return { ...row, server: serverOf(sessionUrl), rules: rules ?? {}, problem: rules === null ? "rules" : error === "reconnect" ? "reconnect" : null, effective: opens?.level ?? null };
	});
	return { rows, total: await total, page: held.page };
}

/** What the agent may do in one mailbox now; null with no access, which a grant whose stored rules do not fit is too: the editor starts again, and saving repairs it. */
export async function grantOf(db: D1Database, userId: string, clientId: string, mailboxId: string, now: number): Promise<GrantView | null> {
	const grant = await db
		.prepare(`SELECT mailbox_id AS mailboxId, level, rules AS rulesJson, expires_at AS expiresAt FROM "grant" WHERE user_id = ?1 AND client_id = ?2 AND ${LIVE} AND mailbox_id = ?4`)
		.bind(userId, clientId, now, mailboxId)
		.first<Omit<GrantView, "rules"> & { rulesJson: string }>();
	if (!grant) return null;
	const { rulesJson, ...rest } = grant;
	const rules = rulesOf(rulesJson);
	return rules ? { ...rest, rules } : null;
}
