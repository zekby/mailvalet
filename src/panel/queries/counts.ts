// How many agents and mailboxes a person has: what the panel's frame and its Overview need of them, without the lists.
import { AGENT_ROWS } from "../../grants/store.ts";

export type Counts = {
	/** Connected mailboxes; agent inboxes are not among them. */
	mailboxes: number;
	/** Mailboxes whose mail server stopped taking the password. */
	broken: number;
	agents: number;
	/** Agents that sign in with a key the panel made. */
	keyAgents: number;
	/** Agents with access to a mailbox now. */
	granted: number;
	/** Agents with access to a mailbox that needs its password. */
	cutOff: number;
};

export async function countsOf(db: D1Database, userId: string, now: number): Promise<Counts> {
	const counts = await db
		.prepare(
			`WITH agent AS (${AGENT_ROWS}),
			live AS (SELECT g.client_id, m.error FROM "grant" g JOIN mailbox_seen m ON m.id = g.mailbox_id WHERE g.user_id = ?1 AND (g.expires_at IS NULL OR g.expires_at > ?2))
			SELECT (SELECT count(*) FROM mailbox WHERE user_id = ?1 AND via_id IS NULL) AS mailboxes,
				(SELECT count(*) FROM mailbox WHERE user_id = ?1 AND error = 'reconnect') AS broken,
				(SELECT count(*) FROM agent) AS agents,
				(SELECT count(*) FROM agent WHERE keyed = 1) AS keyAgents,
				(SELECT count(DISTINCT client_id) FROM live) AS granted,
				(SELECT count(DISTINCT client_id) FROM live WHERE error = 'reconnect') AS cutOff`,
		)
		.bind(userId, now)
		.first<Counts>();
	return counts ?? { mailboxes: 0, broken: 0, agents: 0, keyAgents: 0, granted: 0, cutOff: 0 };
}
