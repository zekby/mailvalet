// What every tool of a manager is made of. The mail tools' kit is src/tools/kit.ts; these never reach a mail server for mail.
import * as z from "zod";
import type { Detail } from "../mcp/activity.ts";
import type { Env } from "../core/env.ts";
import { lineOf } from "../text/clean.ts";
import type { Manager } from "./keys.ts";

export type Ctx = { env: Env; manager: Manager; now: number };

/**
 * `look`: it only reads. `less`: it takes something away (a pause, an access, an agent, a waiting send), so it runs while the
 * person paused every agent. `more`: it gives something, so it does not.
 */
export type Kind = "look" | "less" | "more";

/** A tool's answer with what the activity record keeps of it: the mailbox it was about, and ids. */
export class Done<A = unknown> {
	readonly answer: A;
	readonly mailboxId: string | null;
	readonly detail: Detail | null;
	constructor(answer: A, mailboxId: string | null = null, detail: Detail | null = null) {
		this.answer = answer;
		this.mailboxId = mailboxId;
		this.detail = detail;
	}
}

export type ManageTool = {
	name: string;
	title: string;
	description: string;
	/** It never changes anything: what a manager that only looks is given. */
	reads: boolean;
	/** What the call does, by what it was asked: one tool may give or take away. */
	kind: (args: Record<string, unknown>) => Kind;
	/** It removes something the manager cannot bring back as it was. */
	destructive: boolean;
	input: z.ZodObject<z.ZodRawShape>;
	output: z.ZodObject<z.ZodRawShape>;
	run: (ctx: Ctx, args: Record<string, unknown>) => Promise<unknown>;
};

type Fields = z.ZodRawShape;
type In<S extends Fields> = z.infer<z.ZodObject<S>>;
type Out<O extends Fields> = z.infer<z.ZodObject<O>>;

export function manageTool<S extends Fields, O extends Fields>(t: {
	name: string;
	title: string;
	description: string;
	kind: Kind | ((args: In<S>) => Kind);
	destructive?: boolean;
	input: S;
	output: O;
	run: (ctx: Ctx, args: In<S>) => Promise<Out<O> | Done<Out<O>>>;
}): ManageTool {
	const { kind } = t;
	return {
		name: t.name,
		title: t.title,
		description: t.description,
		reads: kind === "look",
		kind: typeof kind === "function" ? (kind as unknown as ManageTool["kind"]) : () => kind,
		destructive: t.destructive === true,
		input: z.strictObject(t.input),
		output: z.strictObject(t.output),
		run: t.run as unknown as ManageTool["run"],
	};
}

/** An agent's id, as list_agents gives it. */
export const AGENT = z.string().min(1).max(200);
/** A mailbox's id or its address. */
export const MAILBOX = z.string().min(1).max(254);
export const OFFSET = z.number().int().min(0).max(1_000_000).optional().describe("`next_offset` of the answer before");

/** Rows a list answers at once. */
export const PAGE = 50;

/** A page of rows read one past its size: the rows, and where the list goes on. */
export function pageOf<Row>(rows: Row[], offset: number): { rows: Row[]; next: { next_offset?: number } } {
	return { rows: rows.slice(0, PAGE), next: rows.length > PAGE ? { next_offset: offset + PAGE } : {} };
}

/** A name somebody else may have chosen (an app names itself, a mail server names its folders): one clean line, as data. */
export const named = (text: string): string => lineOf(text);
