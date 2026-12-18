// What every tool is made of: its contract (name, hints, input, answer, what it needs of a grant) and its run.
// How answers are named: src/tools/README.md.
import * as z from "zod";
import type { Detail } from "../mcp/activity.ts";
import type { Env } from "../core/env.ts";
import type { Need } from "../grants/rules.ts";
import type { GrantedMailbox } from "../grants/store.ts";
import type { MailServer } from "../mail/server.ts";
import type { Room } from "../mailboxes/open.ts";
import { Said } from "../core/said.ts";
import type { Tally } from "../core/shield.ts";

export type Caller = { userId: string; clientId: string };
export type Ctx = { env: Env; caller: Caller; now: number; granted: GrantedMailbox[] };
/** The grant and the time a decision is made with. */
export type View = { box: GrantedMailbox; now: number };
/**
 * A call on one granted mailbox and its mail server. `again`: the grant and the time as they are now, for a call that waited;
 * it refuses (a Limit) when the person paused the agents or the grant no longer opens the tool (src/mcp/call.ts). `shield`: what
 * the call kept from the agent, for the record only; never told in an answer. `room`: how many more mails read with headers the
 * call can check for a sender rule (src/mailboxes/open.ts); a mail past it is unverified, so a tool asks for no more than that.
 */
export type BoxCtx = Ctx & { box: GrantedMailbox; server: MailServer; again: () => Promise<View>; shield: Tally; room: Room };

/** A sentence for the agent: the input does not fit, the grant does not open it, or the mail is not one it can see. */
export class Limit extends Said {}

/** A picture that goes with an answer as an MCP image block, base64. It never sits in the structured answer. */
export type Media = { type: "image"; data: string; mimeType: string };

/**
 * A tool's answer with what the activity record keeps of it. `asked`: the call waits for the person's yes. `held`: the id of the
 * ask it still waits on, which a host that reads tasks gets as a task (src/asks/tasks.ts). `media`: pictures after the answer.
 */
export class Told<A = unknown> {
	readonly answer: A;
	readonly detail: Detail | null;
	readonly outcome: "done" | "asked";
	readonly held: string | null;
	readonly media: Media[];
	constructor(answer: A, detail: Detail | null = null, outcome: "done" | "asked" = "done", held: string | null = null, media: Media[] = []) {
		this.answer = answer;
		this.detail = detail;
		this.outcome = outcome;
		this.held = held;
		this.media = media;
	}
}

export type Tool = {
	name: string;
	title: string;
	description: string;
	/** What a grant must open for the tool to be listed and run (src/grants/rules.ts). */
	need: Need;
	access: "read" | "write";
	/** It can send something that cannot be taken back, or change what the person sees in the mailbox. */
	destructive: boolean;
	/** It reaches people outside: mail leaves the mailbox. */
	openWorld: boolean;
	scope: "user" | "mailbox";
	input: z.ZodObject<z.ZodRawShape>;
	/** The answer's shape: what `tools/list` tells of it, and what every answer is checked against. Strict, as a client checks it: a key it does not name fails here first. */
	output: z.ZodObject<z.ZodRawShape>;
	run: (ctx: BoxCtx, args: Record<string, unknown>) => Promise<unknown>;
};

type Contract = Omit<Tool, "input" | "output" | "run" | "scope">;
type Fields = z.ZodRawShape;
type In<S extends Fields> = z.infer<z.ZodObject<S>>;
/** A tool answers its output shape, bare or with what the activity record keeps of it. */
type Answer<O extends Fields> = Promise<z.infer<z.ZodObject<O>> | Told<z.infer<z.ZodObject<O>>>>;

/** Undescribed: the server's instructions say every tool takes one of list_mailboxes' `mailbox` values. */
export const MAILBOX = z.string();

/** A tool that acts on one granted mailbox: the input gets `mailbox`. */
export function boxTool<S extends Fields, O extends Fields>(t: Contract & { input: S; output: O; run: (ctx: BoxCtx, args: In<S>) => Answer<O> }): Tool {
	return { ...t, scope: "mailbox", input: z.strictObject({ mailbox: MAILBOX, ...t.input }), output: z.strictObject(t.output), run: t.run as unknown as Tool["run"] };
}

/** A tool about all the agent's mailboxes at once. */
export function userTool<S extends Fields, O extends Fields>(t: Contract & { input: S; output: O; run: (ctx: Ctx, args: In<S>) => Answer<O> }): Tool {
	return { ...t, scope: "user", input: z.strictObject(t.input), output: z.strictObject(t.output), run: t.run as unknown as Tool["run"] };
}

const DATE_TIME = z.iso.datetime({ offset: true });
const DATE = z.iso.date();
/** A day or a time, checked as zod's ISO formats are but without their long patterns in every schema an agent reads. */
export const WHEN = z.string().refine((s) => DATE.safeParse(s).success || DATE_TIME.safeParse(s).success, "Give a day like 2026-12-16 or a time like 2026-12-16T09:00:00Z.");
/** What a `WHEN` input says of itself. */
export const WHEN_ABOUT = "ISO 8601 day or time";
export const whenOf = (text: string): string => new Date(text).toISOString();

const EMAIL = z.email();
/** One address, lowercased. */
export const ADDRESS = z
	.string()
	.trim()
	.toLowerCase()
	.max(254)
	.refine((s) => EMAIL.safeParse(s).success, "Give an email address like name@example.com.");

/** A mail's id, as every tool takes and gives it. */
export const MAIL = z.string().max(200);
/** Where to go on in a list or a text: `next_offset` of the answer before. The cap keeps zod's own largest integer out of every schema. */
export const OFFSET = z.number().int().min(0).max(100_000_000).optional().describe("`next_offset` of the answer before");

export type PanelView = "agents" | "mailboxes" | "approvals" | "settings";
/** A view of the person's panel, for the agent to pass on. */
export const panelUrl = (env: Env, view: PanelView): string => `${env.PUBLIC_URL}/panel/${view}`;
/** Said after a refusal the person can lift: where they do it. Only the agent reads it (src/core/said.ts `more`). */
export const where = (env: Env, view: PanelView): string => `Where: ${panelUrl(env, view)}`;

export const WAIT_MAX = 25;
export const WAIT = z.number().int().min(0).max(WAIT_MAX);
const POLL_MS = 3000;

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, POLL_MS));

/** Runs `look` until it gives something or `seconds` pass; the last answer either way. */
export async function waitFor<T>(seconds: number, look: () => Promise<T | null>): Promise<T | null> {
	const until = Date.now() + seconds * 1000;
	for (;;) {
		const found = await look();
		if (found !== null || Date.now() + POLL_MS > until) return found;
		await pause();
	}
}

/**
 * Looks at the mailbox until what it finds is `enough` or `seconds` pass; the last look either way. Every look after a wait gets
 * the grant and the time as they are then (`ctx.again`), so mail found late is mail the agent may still have: a grant that was
 * narrowed, ended, taken back or paused while the call waited shows nothing more.
 */
export async function lookUntil<T>(ctx: BoxCtx, seconds: number, look: (view: View) => Promise<T>, enough: (found: T) => boolean): Promise<T> {
	const until = Date.now() + seconds * 1000;
	let view: View = { box: ctx.box, now: ctx.now };
	for (;;) {
		const found = await look(view);
		if (enough(found) || Date.now() + POLL_MS > until) return found;
		await pause();
		view = await ctx.again();
	}
}

export const NO_MAIL = "No such mail for this agent. search_mail lists the mail it can read.";
