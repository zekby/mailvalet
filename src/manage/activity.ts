// The record of calls, for a manager: which agent called which tool on which mailbox and how it ended. Counts only: the mail
// ids the record holds stay in the panel.
import * as z from "zod";
import { type ActivityRow, activityOf, OUTCOMES, TOOL_MAX } from "../mcp/activity.ts";
import { iso } from "../core/env.ts";
import { namesFor } from "../panel/queries/names.ts";
import { AGENT, MAILBOX, manageTool, named, PAGE } from "./kit.ts";
import { mailboxNamed } from "./mailboxes.ts";

const CALL = z.strictObject({
	call: z.number(),
	agent: z.string(),
	name: z.string(),
	mailbox: z.string().optional(),
	address: z.string().optional(),
	tool: z.string(),
	outcome: z.enum(OUTCOMES),
	called_at: z.string(),
	ms: z.number().optional(),
	note: z.string().optional().describe("Why it did not run"),
	mails: z.number().optional().describe("How many mails it touched"),
	sent: z.boolean().optional().describe("A mail left the mailbox"),
	about: z.string().optional().describe("Of a manager's call: the agent it changed"),
	access: z.string().optional().describe("Of a manager's call: the access it left"),
});

const mailsOf = (row: ActivityRow): number | undefined => row.detail?.count ?? row.detail?.mails?.length;

export const listActivity = manageTool({
	name: "list_activity",
	title: "List activity",
	description: "The calls agents and managers made, newest first: the tool, the mailbox and how it ended. Kept for 30 days. No subject, address or text of a mail.",
	kind: "look",
	input: {
		agent: AGENT.optional(),
		mailbox: MAILBOX.optional(),
		tool: z.string().max(TOOL_MAX).optional(),
		outcome: z.enum(OUTCOMES).optional(),
		before: z.number().int().positive().optional().describe("`next_before` of the answer before"),
	},
	output: { calls: z.array(CALL), next_before: z.number().optional() },
	run: async ({ env, manager }, { agent, mailbox, tool, outcome, before }) => {
		// A removed mailbox still has calls in the record, under its id.
		const mailboxId = mailbox === undefined ? undefined : ((await mailboxNamed(env.DB, manager.userId, mailbox))?.id ?? mailbox);
		const rows = await activityOf(env.DB, manager.userId, before ?? null, { clientId: agent, mailboxId, tool, outcome }, PAGE);
		const names = await namesFor(env.DB, manager.userId, rows.map((row) => row.clientId), rows.map((row) => row.mailboxId));
		const calls = rows.map((row) => {
			const address = row.mailboxId ? names.mailboxes.get(row.mailboxId) : undefined;
			const mails = mailsOf(row);
			return {
				call: row.id,
				agent: row.clientId,
				name: named(names.agents.get(row.clientId) ?? "A removed agent"),
				...(row.mailboxId ? { mailbox: row.mailboxId } : {}),
				...(address ? { address: named(address) } : {}),
				tool: row.tool,
				outcome: row.outcome,
				called_at: iso(row.at) ?? "",
				...(row.ms === null ? {} : { ms: row.ms }),
				...(row.note ? { note: row.note } : {}),
				...(mails === undefined ? {} : { mails }),
				...(row.detail?.sent ? { sent: true } : {}),
				...(row.detail?.agent ? { about: row.detail.agent } : {}),
				...(row.detail?.access ? { access: row.detail.access } : {}),
			};
		});
		const last = rows.at(-1);
		return { calls, ...(rows.length === PAGE && last ? { next_before: last.id } : {}) };
	},
});
