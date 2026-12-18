// What the agent hears about a send: from send_mail, and from the task of a send that went to the person (src/asks/tasks.ts).
import * as z from "zod";
import { Told } from "../tools/kit.ts";
import { ASK_STATE, SEND_STATES } from "../tools/states.ts";
import type { Ask } from "./store.ts";

/** send_mail's answer, however the send went. */
export const SEND_ANSWER = {
	draft: z.string(),
	state: z.enum(SEND_STATES),
	from: z.string().optional(),
	to: z.array(z.string()).optional(),
	refused: z.array(z.string()).optional().describe("Recipients the mail server did not take"),
	expires_at: z.string().optional(),
	open_this: z.string().optional().describe("Where the person answers"),
	note: z.string().optional(),
};
export type SendAnswer = z.infer<z.ZodObject<typeof SEND_ANSWER>>;

const WAITING = "The person reads it in their Mailvalet panel. Call send_mail again with this `draft` to learn their answer.";
const RUNNING = "The person said yes. Call again in a few seconds.";

/** The answer of a send that went to the person. `approvals`: where they answer, for the agent to pass on. */
export function askAnswer(ask: Ask, approvals: string): Told<SendAnswer> {
	const base = { draft: ask.emailId, state: ASK_STATE[ask.state] };
	const detail = { draft: ask.emailId };
	if (ask.state === "waiting") return new Told({ ...base, expires_at: new Date(ask.expiresAt * 1000).toISOString(), open_this: approvals, note: WAITING }, detail, "asked", ask.id);
	if (ask.state === "running") return new Told({ ...base, note: RUNNING }, detail, "done", ask.id);
	return new Told({ ...base, ...(ask.reason ? { note: ask.reason } : {}) }, detail);
}
