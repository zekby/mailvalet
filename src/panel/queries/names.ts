// Names for ids, and ids for a typed name: what the panel's pickers search, and what its rows are named by.
import { AGENT_ROWS } from "../../grants/store.ts";
import { serverOf } from "./mailboxes.ts";

/** A picker shows this many; the person types to find the rest. */
export const NAMES_MAX = 20;

/** An agent by its name, or a mailbox by its address. */
export type Named = { id: string; name: string };

// SQLite folds the case of ASCII letters only, so it folds both the name and the search.
const fits = (name: string, id: string): string => `(?2 = '' OR instr(lower(${name}), lower(?2)) > 0) AND (?3 IS NULL OR ${id} = ?3)`;

/** The person's agents whose name holds `q`, by name; with `id`, that one alone. */
export async function agentNames(db: D1Database, userId: string, q: string, id: string | null): Promise<Named[]> {
	const { results } = await db
		.prepare(`WITH agent AS (${AGENT_ROWS}) SELECT clientId AS id, name FROM agent WHERE ${fits("name", "clientId")} ORDER BY name COLLATE NOCASE, clientId LIMIT ${NAMES_MAX}`)
		.bind(userId, q, id)
		.all<Named>();
	return results;
}

/** The person's mailboxes whose address holds `q`, by address; with `id`, that one alone. `without`: an agent, whose mailboxes are left out. */
export async function mailboxNames(db: D1Database, userId: string, q: string, id: string | null, without: string | null, now: number): Promise<Named[]> {
	const { results } = await db
		.prepare(
			`SELECT id, address AS name FROM mailbox WHERE user_id = ?1 AND ${fits("address", "id")}
			 AND (?4 IS NULL OR id NOT IN (SELECT mailbox_id FROM "grant" WHERE user_id = ?1 AND client_id = ?4 AND (expires_at IS NULL OR expires_at > ?5)))
			 ORDER BY address COLLATE NOCASE, id LIMIT ${NAMES_MAX}`,
		)
		.bind(userId, q, id, without, now)
		.all<Named>();
	return results;
}

const listOf = (ids: Iterable<string | null>): string => JSON.stringify([...new Set(ids)].filter((id) => id !== null));

/**
 * The names of these agents, and the addresses and mail server hosts of these mailboxes, by id. One that was removed is not among
 * them. A manager (src/manage/) is named here too, since the activity record holds its calls.
 */
export async function namesFor(db: D1Database, userId: string, clientIds: Iterable<string>, mailboxIds: Iterable<string | null>): Promise<{ agents: Map<string, string>; mailboxes: Map<string, string>; servers: Map<string, string> }> {
	const [agents, mailboxes] = await Promise.all([
		db.prepare(`WITH agent AS (${AGENT_ROWS}) SELECT clientId AS id, name FROM agent WHERE clientId IN (SELECT value FROM json_each(?2))
			 UNION ALL SELECT id, name FROM manager WHERE user_id = ?1 AND id IN (SELECT value FROM json_each(?2))`).bind(userId, listOf(clientIds)).all<Named>(),
		db.prepare("SELECT id, address AS name, session_url AS sessionUrl FROM mailbox_seen WHERE user_id = ?1 AND id IN (SELECT value FROM json_each(?2))").bind(userId, listOf(mailboxIds)).all<Named & { sessionUrl: string }>(),
	]);
	const byId = (rows: Named[]): Map<string, string> => new Map(rows.map((row) => [row.id, row.name]));
	return { agents: byId(agents.results), mailboxes: byId(mailboxes.results), servers: new Map(mailboxes.results.map((box) => [box.id, serverOf(box.sessionUrl)])) };
}
