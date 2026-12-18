// One call of a manager, start to end: counted, held to what its key may do, stopped by the person's pause when it would give
// something, run, and written to the activity record however it ended.
import { isPaused } from "../auth/account.ts";
import { type Detail, type Outcome, rememberCall, shielded } from "../mcp/activity.ts";
import { blocked, type ShieldKind } from "../core/shield.ts";
import type { Env } from "../core/env.ts";
import { later } from "../core/later.ts";
import { logFailure } from "../core/logs.ts";
import { MailServerError } from "../mail/server.ts";
import { answerOf, type Result } from "../mcp/call.ts";
import { countCall } from "../guards/quota.ts";
import { alertManager } from "../telegram/alerts.ts";
import { Limit, where } from "../tools/kit.ts";
import type { Manager } from "./keys.ts";
import { Done, type ManageTool } from "./kit.ts";

export const LOOKS_ONLY = "This manager only looks. The person can make one that manages in their Mailvalet panel.";
export const PAUSED = "The person paused every agent. Until they resume in their Mailvalet panel, a manager only looks and takes away.";
const BROKE = "Mailvalet could not run it. Try again later.";

type Ran = { result: Result; outcome: Outcome; note: string | null; detail: Detail | null; mailboxId: string | null };

/**
 * A call that did not run to an answer. The record's note is `said`; `more` only the manager reads (src/core/said.ts). `block`:
 * why it was kept from running, counted in the record (src/core/shield.ts): `manager` when its key does not open it, `paused`.
 */
const ended = (outcome: "refused" | "failed", said: string, more: string | null = null, block: ShieldKind | null = null): Ran => ({
	result: { content: [{ type: "text", text: more ? `${said} ${more}` : said }], isError: true },
	outcome,
	note: said,
	detail: shielded(null, blocked(block)),
	mailboxId: null,
});

/** A tool is listed when the manager's key opens it: one that only looks gets the tools that only read. */
export const listedFor = (manager: Manager, tools: readonly ManageTool[]): ManageTool[] => tools.filter((tool) => tool.reads || (manager.may === "manage" && (tool.name !== "create_agent" || manager.agentKeys === true)));

async function gated(env: Env, manager: Manager, now: number, tool: ManageTool, args: Record<string, unknown>): Promise<Ran> {
	const kind = tool.kind(args);
	if (kind !== "look" && manager.may !== "manage") return ended("refused", LOOKS_ONLY, where(env, "settings"), "manager");
	if ((tool.name === "create_agent" || (tool.name === "update_agent" && args.new_key === true)) && !manager.agentKeys) {
		return ended("refused", "Only a manager explicitly allowed to issue agent keys can do this.", where(env, "settings"), "manager");
	}
	if (kind === "more" && (await isPaused(env.DB, manager.userId))) return ended("refused", PAUSED, where(env, "settings"), "paused");
	try {
		const raw = await tool.run({ env, manager, now }, args);
		const done = raw instanceof Done ? raw : new Done(raw);
		return { result: answerOf(done.answer), outcome: "done", note: null, detail: done.detail, mailboxId: done.mailboxId };
	} catch (error) {
		if (error instanceof Limit) return ended("refused", error.message, error.more, error.block);
		if (error instanceof MailServerError) return ended("failed", error.message, error.more);
		throw error;
	}
}

/** Counts, gates and runs one call, and records how it ended, an unexpected failure too. */
export async function managed(env: Env, manager: Manager, now: number, tool: ManageTool, args: Record<string, unknown>): Promise<Result> {
	const started = Date.now();
	const over = await countCall(env, manager.userId, now);
	const ran = over
		? ended("refused", over)
		: await gated(env, manager, now, tool, args).catch((error: unknown) => {
				logFailure("manage_failed", error, { tool: tool.name });
				return ended("failed", BROKE);
			});
	await rememberCall(env.DB, { userId: manager.userId, clientId: manager.id, mailboxId: ran.mailboxId, tool: tool.name, outcome: ran.outcome, note: ran.note, detail: ran.detail, at: now, ms: Date.now() - started });
	// The person hears in Telegram of what a manager gave, and of a pause, which a manager cannot take back (src/telegram/alerts.ts).
	if (ran.outcome === "done" && (tool.name === "pause_agents" || tool.kind(args) === "more")) {
		await later(alertManager(env, manager.userId, manager.id, tool.name, now).catch((error: unknown) => logFailure("telegram_alert_failed", error)));
	}
	return ran.result;
}
