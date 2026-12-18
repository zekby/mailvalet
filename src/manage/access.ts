// What each agent may do in each mailbox, for a manager: the list, and setting or taking away one. `full`, which sends without
// asking, is not among the levels a manager sets: with it, and the yes that stays in the browser, no mail leaves on a manager's word.
import * as z from "zod";
import { agentKindOf } from "../auth/agent-keys.ts";
import { iso } from "../core/env.ts";
import { count } from "../core/metrics.ts";
import { LEVELS, type Level, RULES, rulesOf } from "../grants/rules.ts";
import { AGENT_ROWS, changeGrant } from "../grants/store.ts";
import { Limit, WHEN, WHEN_ABOUT, whenOf } from "../tools/kit.ts";
import { NO_AGENT } from "./agents.ts";
import { AGENT, Done, MAILBOX, manageTool, named, OFFSET, PAGE, pageOf } from "./kit.ts";
import { mailboxNamed, NO_MAILBOX } from "./mailboxes.ts";

/** The levels a manager gives. */
export const GIVEN = LEVELS.filter((level): level is Exclude<Level, "full"> => level !== "full");
const NONE = "none";

const HELD = z.strictObject({
	agent: z.string(),
	name: z.string(),
	mailbox: z.string(),
	address: z.string(),
	access: z.enum(LEVELS),
	rules: RULES,
	expires_at: z.string().optional(),
	broken: z.boolean().optional().describe("The stored rules do not fit, so this access opens nothing. Set it again with set_access."),
});

type Stored = { clientId: string; name: string; mailboxId: string; address: string; level: Level; rulesJson: string; expiresAt: number | null };

// ?1 the person, ?2 now, ?3 the agent and ?4 the mailbox (null for every one). A grant past its end time is not read.
const LISTED = `WITH agent AS (${AGENT_ROWS})
SELECT g.client_id AS clientId, agent.name, m.id AS mailboxId, m.address, g.level, g.rules AS rulesJson, g.expires_at AS expiresAt
FROM "grant" g JOIN mailbox m ON m.id = g.mailbox_id AND m.user_id = ?1 JOIN agent ON agent.clientId = g.client_id
WHERE g.user_id = ?1 AND (g.expires_at IS NULL OR g.expires_at > ?2) AND (?3 IS NULL OR g.client_id = ?3) AND (?4 IS NULL OR m.id = ?4)
ORDER BY agent.name COLLATE NOCASE, g.client_id, m.address COLLATE NOCASE, m.id LIMIT ?5 OFFSET ?6`;

export const listAccess = manageTool({
	name: "list_access",
	title: "List access",
	description: "What each agent may do in each mailbox now: the level, the rules that narrow it, and when it ends. `agent` and `mailbox` narrow the list.",
	kind: "look",
	input: { agent: AGENT.optional(), mailbox: MAILBOX.optional(), offset: OFFSET },
	output: { access: z.array(HELD), next_offset: z.number().optional() },
	run: async ({ env, manager, now }, { agent, mailbox, offset = 0 }) => {
		const box = mailbox === undefined ? null : await mailboxNamed(env.DB, manager.userId, mailbox);
		if (mailbox !== undefined && !box) throw new Limit(NO_MAILBOX);
		const found = await env.DB.prepare(LISTED).bind(manager.userId, now, agent ?? null, box?.id ?? null, PAGE + 1, offset).all<Stored>();
		const { rows, next } = pageOf(found.results, offset);
		const access = rows.map((row) => {
			const until = iso(row.expiresAt);
			const rules = rulesOf(row.rulesJson);
			return { agent: row.clientId, name: named(row.name), mailbox: row.mailboxId, address: named(row.address), access: row.level, rules: rules ?? {}, ...(until ? { expires_at: until } : {}), ...(rules ? {} : { broken: true }) };
		});
		return { access, ...next };
	},
});

export const setAccess = manageTool({
	name: "set_access",
	title: "Set access",
	description:
		"Sets what one agent may do in one mailbox, in place of what it could before. `none` takes its access there away. `codes`: sign-in codes only. `read`: search and read. `draft`: also write drafts and sort mail. `ask`: also send, after the person's yes to each mail. Sending without asking is given only by the person in their panel.",
	kind: ({ access }) => (access === NONE ? "less" : "more"),
	input: {
		agent: AGENT,
		mailbox: MAILBOX,
		access: z.enum([NONE, ...GIVEN]),
		rules: RULES.optional().describe("Narrows the access. Left out: no rule"),
		expires_at: WHEN.optional().describe(`${WHEN_ABOUT}. Left out: until it is taken away`),
	},
	output: { agent: z.string(), mailbox: z.string(), access: z.enum([NONE, ...GIVEN]), expires_at: z.string().optional() },
	run: async ({ env, manager, now }, { agent, mailbox, access, rules, expires_at }) => {
		const box = await mailboxNamed(env.DB, manager.userId, mailbox);
		if (!box) throw new Limit(NO_MAILBOX);
		const until = expires_at === undefined ? null : whenOf(expires_at);
		const expiresAt = until === null ? null : Math.floor(Date.parse(until) / 1000);
		if (access !== NONE && expiresAt !== null && expiresAt <= now) throw new Limit("`expires_at` is in the past.");
		const grant = access === NONE ? null : { level: access, rules: rules ?? {}, expiresAt };
		if (!(await changeGrant(env.DB, manager.userId, agent, box.id, grant, now))) throw new Limit(NO_AGENT);
		if (grant) count(env, { event: "grant_set", level: grant.level, agent: agentKindOf(agent) });
		return new Done({ agent, mailbox: box.id, access, ...(grant && until ? { expires_at: until } : {}) }, box.id, { agent, access });
	},
});
