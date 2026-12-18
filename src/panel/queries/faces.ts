// The first few agents with access to each mailbox: the faces a mailbox's row shows beside its count of agents.
import { type Agent, AGENT_ROWS } from "../../grants/store.ts";

/** A mailbox's row shows this many agents; its count tells of the rest. */
export const FACES_MAX = 3;

type Placed = { mailboxId: string; clientId: string; name: string; keyed: number };

/** By mailbox id: the first agents by name among those with access now. A mailbox no agent has access to is not among them. */
export async function facesOf(db: D1Database, userId: string, mailboxIds: string[], now: number): Promise<Map<string, Agent[]>> {
	const faces = new Map<string, Agent[]>();
	if (mailboxIds.length === 0) return faces;
	const { results } = await db
		.prepare(
			`WITH agent AS (${AGENT_ROWS}),
			placed AS (
				SELECT g.mailbox_id AS mailboxId, agent.clientId, agent.name, agent.keyed, row_number() OVER (PARTITION BY g.mailbox_id ORDER BY agent.name COLLATE NOCASE, agent.clientId) AS place
				FROM "grant" g JOIN agent ON agent.clientId = g.client_id
				WHERE g.user_id = ?1 AND (g.expires_at IS NULL OR g.expires_at > ?2) AND g.mailbox_id IN (SELECT value FROM json_each(?3))
			)
			SELECT mailboxId, clientId, name, keyed FROM placed WHERE place <= ${FACES_MAX} ORDER BY mailboxId, place`,
		)
		.bind(userId, now, JSON.stringify(mailboxIds))
		.all<Placed>();
	for (const { mailboxId, keyed, ...agent } of results) faces.set(mailboxId, [...(faces.get(mailboxId) ?? []), { ...agent, keyed: keyed === 1 }]);
	return faces;
}
