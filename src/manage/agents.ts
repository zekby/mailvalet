// The person's agents, for a manager: the list, a new key agent, its name and key, removing one, and the pause.
import * as z from "zod";
import { isPaused, setPaused } from "../auth/account.ts";
import { createKeyAgent, KEY_AGENTS_MAX, NAME_MAX, renameKeyAgent, renewKey } from "../auth/agent-keys.ts";
import { iso } from "../core/env.ts";
import { AGENT_ROWS, knownAgent, removeAgent } from "../grants/store.ts";
import { Limit, panelUrl } from "../tools/kit.ts";
import { AGENT, Done, manageTool, named, OFFSET, PAGE, pageOf } from "./kit.ts";

export const NO_AGENT = "No such agent. list_agents lists the person's agents.";
const NO_KEY_AGENT = "No such key agent. An app that signs in keeps its own name and has no key: list_agents says how each agent signs in.";

export const SENDS_ALONE = "This agent sends without asking in a mailbox, so only the person makes it a new key, in their panel. Lower that access with set_access first, or leave the key.";

/** A new key for an agent that holds `full` would let its holder send with no yes: the one thing no manager does (README.md). */
async function sendsAlone(db: D1Database, userId: string, agent: string, now: number): Promise<boolean> {
	const row = await db.prepare(`SELECT 1 FROM "grant" WHERE user_id = ?1 AND client_id = ?2 AND level = 'full' AND (expires_at IS NULL OR expires_at > ?3) LIMIT 1`).bind(userId, agent, now).first();
	return row !== null;
}

const NAME = z.string().trim().min(1).max(NAME_MAX);
const AGENT_ROW = z.strictObject({
	agent: z.string(),
	name: z.string(),
	sign_in: z.enum(["key", "oauth"]),
	mailboxes: z.number().describe("Mailboxes it has access to now"),
	last_call_at: z.string().optional(),
});

type Listed = { clientId: string; name: string; keyed: number; mailboxes: number; lastCallAt: number | null };

// ?1 the person, ?2 now, ?3 the search ('' for none).
const LISTED = `WITH agent AS (${AGENT_ROWS}),
held AS (SELECT client_id, count(*) AS mailboxes FROM "grant" WHERE user_id = ?1 AND (expires_at IS NULL OR expires_at > ?2) GROUP BY client_id)
SELECT agent.clientId, agent.name, agent.keyed, coalesce(held.mailboxes, 0) AS mailboxes, (SELECT max(at) FROM activity WHERE user_id = ?1 AND client_id = agent.clientId) AS lastCallAt
FROM agent LEFT JOIN held ON held.client_id = agent.clientId
WHERE ?3 = '' OR instr(lower(agent.name), lower(?3)) > 0
ORDER BY agent.name COLLATE NOCASE, agent.clientId LIMIT ?4 OFFSET ?5`;

export const listAgents = manageTool({
	name: "list_agents",
	title: "List agents",
	description: "The person's agents by name, how each signs in and how many mailboxes it has access to, and whether the person paused every agent.",
	kind: "look",
	input: { q: z.string().trim().max(NAME_MAX).optional().describe("Only agents whose name holds this"), offset: OFFSET },
	output: { paused: z.boolean(), agents: z.array(AGENT_ROW), next_offset: z.number().optional() },
	run: async ({ env, manager, now }, { q, offset = 0 }) => {
		const [paused, found] = await Promise.all([
			isPaused(env.DB, manager.userId),
			env.DB.prepare(LISTED).bind(manager.userId, now, q ?? "", PAGE + 1, offset).all<Listed>(),
		]);
		const { rows, next } = pageOf(found.results, offset);
		const agents = rows.map((row) => {
			const last = iso(row.lastCallAt);
			return { agent: row.clientId, name: named(row.name), sign_in: row.keyed === 1 ? ("key" as const) : ("oauth" as const), mailboxes: row.mailboxes, ...(last ? { last_call_at: last } : {}) };
		});
		return { paused, agents, ...next };
	},
});

export const createAgent = manageTool({
	name: "create_agent",
	title: "Create an agent",
	description: "Makes an agent that signs in with a key, and answers the key this once. It has no access until set_access gives it some.",
	kind: "more",
	input: { name: NAME.describe("How the person knows it in their panel") },
	output: { agent: z.string(), name: z.string(), key: z.string(), mcp_url: z.string(), note: z.string() },
	run: async ({ env, manager, now }, { name }) => {
		const made = await createKeyAgent(env.DB, manager.userId, name, now);
		if (!made) throw new Limit(`The person already has ${KEY_AGENTS_MAX} key agents. Remove one with remove_agent first.`);
		const answer = { agent: made.clientId, name, key: made.key, mcp_url: `${env.PUBLIC_URL}/mcp`, note: "The agent sends the key as `Authorization: Bearer <key>` to `mcp_url`. The key is kept nowhere: update_agent makes a new one." };
		return new Done(answer, null, { agent: made.clientId });
	},
});

export const updateAgent = manageTool({
	name: "update_agent",
	title: "Rename an agent or renew its key",
	description: "Renames a key agent, or makes it a new key: the old key stops working at once, its access stays. No new key for an agent that sends without asking.",
	kind: "more",
	input: { agent: AGENT, name: NAME.optional(), new_key: z.boolean().optional() },
	output: { agent: z.string(), name: z.string().optional(), key: z.string().optional() },
	run: async ({ env, manager, now }, { agent, name, new_key }) => {
		if (name === undefined && !new_key) throw new Limit("Give `name`, `new_key`, or both.");
		if (new_key && (await sendsAlone(env.DB, manager.userId, agent, now))) throw new Limit(SENDS_ALONE);
		if (name !== undefined && !(await renameKeyAgent(env.DB, manager.userId, agent, name, now))) throw new Limit(NO_KEY_AGENT);
		const renewed = new_key ? await renewKey(env.DB, manager.userId, agent, now) : null;
		if (new_key && !renewed) throw new Limit(NO_KEY_AGENT);
		return new Done({ agent, ...(name === undefined ? {} : { name }), ...(renewed ? { key: renewed.key } : {}) }, null, { agent });
	},
});

export const removeAgentTool = manageTool({
	name: "remove_agent",
	title: "Remove an agent",
	description: "Takes an agent away for good: its access in every mailbox, its waiting sends, and its key or sign-in.",
	kind: "less",
	destructive: true,
	input: { agent: AGENT },
	output: { agent: z.string() },
	run: async ({ env, manager }, { agent }) => {
		if (!(await knownAgent(env.DB, manager.userId, agent))) throw new Limit(NO_AGENT);
		await removeAgent(env.DB, manager.userId, agent);
		return new Done({ agent }, null, { agent });
	},
});

export const pauseAgents = manageTool({
	name: "pause_agents",
	title: "Pause every agent",
	description: "Stops every agent at once: each call is refused until the person resumes in their panel. A manager cannot resume.",
	kind: "less",
	input: {},
	output: { paused: z.boolean(), note: z.string(), open_this: z.string() },
	run: async ({ env, manager, now }) => {
		// A pause that already stands keeps the time the person set it.
		if (!(await isPaused(env.DB, manager.userId))) await setPaused(env.DB, manager.userId, true, now);
		return { paused: true, note: "Access and rules stay as they are. Only the person can resume, at `open_this`.", open_this: panelUrl(env, "settings") };
	},
});
