// What a chat message about a send names, where the person answers it in the panel, and how long a shown draft counts.
import type { Ask } from "../asks/store.ts";
import type { Env } from "../core/env.ts";
import { namesFor } from "../panel/queries/names.ts";
import { panelUrl } from "../tools/kit.ts";
import type { AskFacts } from "./format.ts";

/** A yes counts this long after the draft was shown; the minute cron hides the draft again after it. */
export const SHOWN_MINUTES = 10;

export const approvalsOf = (env: Env): string => panelUrl(env, "approvals");

export async function factsOf(db: D1Database, ask: Ask): Promise<AskFacts> {
	const names = await namesFor(db, ask.userId, [ask.clientId], [ask.mailboxId]);
	return { id: ask.id, agent: names.agents.get(ask.clientId) ?? "An agent", mailbox: names.mailboxes.get(ask.mailboxId) ?? "a mailbox", expiresAt: ask.expiresAt };
}
