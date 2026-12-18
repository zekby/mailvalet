// The sends that wait for the person's yes, for a manager: which there are, and saying no to one. A manager never says yes,
// and never sees a draft: who it goes to and what it says stay in the mailbox and the person's browser.
import * as z from "zod";
import { ASK_COLUMNS, type Ask, type AskState, BY_MANAGER, decide, settleAsks } from "../asks/store.ts";
import { iso } from "../core/env.ts";
import { namesFor } from "../panel/queries/names.ts";
import { Limit } from "../tools/kit.ts";
import { ASK_STATE, SEND_STATES, type SendState } from "../tools/states.ts";
import { AGENT, Done, MAILBOX, manageTool, named, OFFSET, PAGE, pageOf } from "./kit.ts";
import { mailboxNamed, NO_MAILBOX } from "./mailboxes.ts";

const WAITING: SendState = "waiting_for_person";
const STORED = Object.fromEntries(Object.entries(ASK_STATE).map(([stored, said]) => [said, stored])) as Record<SendState, AskState>;

const SEND = z.strictObject({
	send: z.string(),
	agent: z.string(),
	name: z.string(),
	mailbox: z.string(),
	address: z.string().optional(),
	state: z.enum(SEND_STATES),
	asked_at: z.string(),
	expires_at: z.string().optional().describe("When a waiting send ends unanswered"),
	decided_at: z.string().optional(),
	note: z.string().optional(),
});

export const listSends = manageTool({
	name: "list_sends",
	title: "List sends",
	description: "The sends agents asked the person for: which agent, from which mailbox, and their state. Never the mail itself. Only the person says yes, in their panel.",
	kind: "look",
	input: { state: z.enum(SEND_STATES).optional().describe("Left out: the ones that wait"), agent: AGENT.optional(), mailbox: MAILBOX.optional(), offset: OFFSET },
	output: { sends: z.array(SEND), next_offset: z.number().optional() },
	run: async ({ env, manager, now }, { state = WAITING, agent, mailbox, offset = 0 }) => {
		const box = mailbox === undefined ? null : await mailboxNamed(env.DB, manager.userId, mailbox);
		if (mailbox !== undefined && !box) throw new Limit(NO_MAILBOX);
		await settleAsks(env.DB, manager.userId, now);
		const found = await env.DB.prepare(`SELECT ${ASK_COLUMNS} FROM ask WHERE user_id = ?1 AND state = ?2 AND (?3 IS NULL OR client_id = ?3) AND (?4 IS NULL OR mailbox_id = ?4) ORDER BY created_at DESC, id LIMIT ?5 OFFSET ?6`)
			.bind(manager.userId, STORED[state], agent ?? null, box?.id ?? null, PAGE + 1, offset)
			.all<Ask>();
		const { rows, next } = pageOf(found.results, offset);
		const names = await namesFor(env.DB, manager.userId, rows.map((row) => row.clientId), rows.map((row) => row.mailboxId));
		const sends = rows.map((row) => {
			const address = names.mailboxes.get(row.mailboxId);
			const decided = iso(row.decidedAt);
			return {
				send: row.id,
				agent: row.clientId,
				name: named(names.agents.get(row.clientId) ?? "A removed agent"),
				mailbox: row.mailboxId,
				...(address ? { address: named(address) } : {}),
				state: ASK_STATE[row.state],
				asked_at: iso(row.createdAt) ?? "",
				...(row.state === "waiting" ? { expires_at: iso(row.expiresAt) ?? "" } : {}),
				...(decided ? { decided_at: decided } : {}),
				...(row.reason ? { note: row.reason } : {}),
			};
		});
		return { sends, ...next };
	},
});

export const declineSend = manageTool({
	name: "decline_send",
	title: "Decline a waiting send",
	description: "Says no to a send that waits for the person: nothing is sent, and the draft stays in the mailbox.",
	kind: "less",
	input: { send: z.string().min(1).max(100).describe("`send` of list_sends") },
	output: { send: z.string(), state: z.enum(SEND_STATES) },
	run: async ({ env, manager, now }, { send }) => {
		const ask = await decide(env.DB, manager.userId, send, false, now, BY_MANAGER);
		if (!ask) throw new Limit("No such send waits. list_sends lists the ones that do.");
		return new Done({ send, state: ASK_STATE[ask.state] }, ask.mailboxId, { agent: ask.clientId });
	},
});
