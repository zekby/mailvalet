// One tool call, start to end: counted, stopped by the person's pause, gated by the agent's grant on the mailbox, run, and written
// to the activity record however it ended.
import { isPaused } from "../auth/account.ts";
import { type Detail, type Outcome, rememberCall, shielded } from "./activity.ts";
import type { Env } from "../core/env.ts";
import { blocked, type ShieldKind, Tally } from "../core/shield.ts";
import { allows, type Need } from "../grants/rules.ts";
import { boxNamed, type GrantedMailbox, grantedMailboxes } from "../grants/store.ts";
import { MailServerError } from "../mail/server.ts";
import { needsReconnect } from "../mailboxes/reconnect.ts";
import { withServer } from "../mailboxes/open.ts";
import { countCall } from "../guards/quota.ts";
import { type BoxCtx, type Caller, Limit, type Media, Told, type Tool, where } from "../tools/kit.ts";
import { RECONNECT } from "../tools/mailboxes.ts";
import { logFailure } from "../core/logs.ts";
import { count } from "../core/metrics.ts";

export type Result = { content: ({ type: "text"; text: string } | Media)[]; structuredContent?: Record<string, unknown>; isError?: boolean };
/** A call's answer, and the id of the ask it still waits on (src/tools/kit.ts `Told`). */
export type Answer = { result: Result; held: string | null };

/** What one request knows of its caller: whether the person paused every agent, and the mailboxes granted now. */
export type State = { paused: boolean; granted: GrantedMailbox[] };

export async function stateOf(env: Env, caller: Caller, now: number): Promise<State> {
	const [paused, granted] = await Promise.all([isPaused(env.DB, caller.userId), grantedMailboxes(env, caller.userId, caller.clientId, now)]);
	return { paused, granted };
}

type Ran = Answer & { outcome: Outcome; note: string | null; detail: Detail | null; mailboxId: string | null };

/**
 * A tool's answer: as JSON text for every client, and as structuredContent for the ones that read it against the tool's output
 * shape. Pictures follow the text as image blocks.
 */
export const answerOf = (value: unknown, media: Media[] = []): Result => ({ content: [{ type: "text", text: JSON.stringify(value) }, ...media], structuredContent: value as Record<string, unknown> });

/**
 * A call that did not run to an answer. The record's note is `said`; `more` names mail data, so only the agent reads it
 * (src/core/said.ts). `block`: the kind of refusal the record counts.
 */
const ended = (outcome: "refused" | "failed", said: string, mailboxId: string | null = null, more: string | null = null, block: ShieldKind | null = null): Ran => ({
	result: { content: [{ type: "text", text: more ? `${said} ${more}` : said }], isError: true },
	held: null,
	outcome,
	note: said,
	detail: shielded(null, blocked(block)),
	mailboxId,
});

const PANEL = "The person can change this in their Mailvalet panel.";
export const PAUSED = "The person paused every agent. Nothing runs until they resume in their Mailvalet panel.";
export const NO_MAILBOX = "No such mailbox for this agent. Call list_mailboxes.";
const BROKE = "Mailvalet could not run it. Try again later.";
const DOES: Record<Need, string> = { list: "use", codes: "read sign-in codes in", read: "read mail in", draft: "write drafts in", organize: "organize mail in", send: "send mail from" };

export const closed = (box: GrantedMailbox, need: Need): string => `This agent may not ${DOES[need]} this mailbox: its access there is \`${box.level}\`. ${PANEL}`;

/** Runs the tool; a Limit or a mail server's refusal comes back as words for the agent. The record gets what the call kept back either way. */
async function run(env: Env, tool: Tool, args: Record<string, unknown>, ctx: BoxCtx, box: GrantedMailbox | null): Promise<Ran> {
	const ran = await ranOf(env, tool, args, ctx, box);
	return { ...ran, detail: shielded(ran.detail, ctx.shield.shield()) };
}

async function ranOf(env: Env, tool: Tool, args: Record<string, unknown>, ctx: BoxCtx, box: GrantedMailbox | null): Promise<Ran> {
	const mailboxId = box?.id ?? null;
	try {
		const raw = await tool.run(ctx, args);
		if (box && tool.access === "read") await ctx.again();
		const told = raw instanceof Told ? raw : new Told(raw);
		return { result: answerOf(told.answer, told.media), held: told.held, outcome: told.outcome, note: null, detail: told.detail, mailboxId };
	} catch (error) {
		if (error instanceof Limit) {
			if (error.block) ctx.shield.add(error.block);
			return ended("refused", error.message, mailboxId, error.more);
		}
		if (!(error instanceof MailServerError)) throw error;
		if (error.fault !== "refused") return ended("failed", error.message, mailboxId, error.more);
		if (box) await needsReconnect(env, box, ctx.now);
		return ended("failed", RECONNECT, mailboxId, where(env, "mailboxes"));
	}
}

async function gated(env: Env, caller: Caller, now: number, tool: Tool, args: Record<string, unknown>, state: State): Promise<Ran> {
	if (state.paused) return ended("refused", PAUSED, null, where(env, "settings"), "paused");
	const base = { env, caller, now, granted: state.granted, shield: new Tally() };
	if (tool.scope === "user") return run(env, tool, args, base as BoxCtx, null);
	const box = boxNamed(state.granted, String(args.mailbox ?? ""));
	if (!box) return ended("refused", NO_MAILBOX, null, null, "no_mailbox");
	if (!allows(box.level, box.rules, tool.need)) return ended("refused", closed(box, tool.need), box.id, where(env, "agents"), "level");
	if (box.error) return ended("failed", RECONNECT, box.id, where(env, "mailboxes"));
	const started = Math.floor(Date.now() / 1000);
	// For a call that waited (src/tools/kit.ts `lookUntil`): what the caller may do is read again, at the time it is then.
	const again = async () => {
		const later = now + Math.max(0, Math.floor(Date.now() / 1000) - started);
		const fresh = await stateOf(env, caller, later);
		if (fresh.paused) throw new Limit(PAUSED, where(env, "settings"), "paused");
		const held = fresh.granted.find((one) => one.id === box.id);
		if (!held || held.error || held.revision !== box.revision || held.authRevision !== box.authRevision) throw new Limit(NO_MAILBOX, null, "no_mailbox");
		if (!allows(held.level, held.rules, tool.need)) throw new Limit(closed(held, tool.need), where(env, "agents"), "level");
		return { box: held, now: later };
	};
	return withServer(env, box, (server, room) => run(env, tool, args, { ...base, box, server, again, room }, box));
}

/** Counts, gates and runs one call, and records how it ended, an unexpected failure too. */
export async function called(env: Env, caller: Caller, now: number, tool: Tool, args: Record<string, unknown>, state: State): Promise<Answer> {
	const started = Date.now();
	const over = await countCall(env, caller.userId, now);
	const ran = over
		? ended("refused", over)
		: await gated(env, caller, now, tool, args, state).catch((error: unknown) => {
				logFailure("tool_failed", error, { tool: tool.name });
				return ended("failed", BROKE);
			});
	await rememberCall(env.DB, { ...caller, mailboxId: ran.mailboxId, tool: tool.name, outcome: ran.outcome, note: ran.note, detail: ran.detail, at: now, ms: Date.now() - started });
	count(env, { event: "tool_called", tool: tool.name, outcome: ran.outcome });
	return { result: ran.result, held: ran.held };
}
