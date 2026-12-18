// The live webhooks as the watcher's run finds them (src/events/watch.ts): each with the grant its agent holds on the mailbox
// now. The grant is read again at every run, so what a person changed in their panel counts from the next minute.
import { EventsError } from "@modelcontextprotocol/server/ext/events";
import { type Env, nowSeconds } from "../core/env.ts";
import { allows } from "../grants/rules.ts";
import type { GrantedMailbox } from "../grants/store.ts";
import { logFailure } from "../core/logs.ts";
import { MailServerError } from "../mail/server.ts";
import { needsReconnect } from "../mailboxes/reconnect.ts";
import { type State, stateOf } from "../mcp/call.ts";
import { eventsFor } from "./events.ts";
import type { HookRow } from "./hooks.ts";
import { principalOf } from "./model.ts";

const ENDED = "This agent may no longer read this mailbox.";

/** A webhook with its agent's grant. `quiet`: nothing is posted to it, because its person paused the agents or the mailbox must be connected again. */
export type Held = { hook: HookRow; box: GrantedMailbox; quiet: boolean };

/** The webhooks whose agent may still read the mailbox, by id. One that lost its mailbox is ended. */
export async function heldNow(env: Env, hooks: HookRow[], now: number): Promise<Map<string, Held>> {
	const { hooked } = eventsFor(env);
	const states = new Map<string, Promise<State>>();
	const held = new Map<string, Held>();
	for (const hook of hooks) {
		const caller = { userId: hook.userId, clientId: hook.clientId };
		const key = principalOf(caller);
		const state = await (states.get(key) ?? states.set(key, stateOf(env, caller, now)).get(key));
		const box = state?.granted.find((one) => one.id === hook.mailboxId);
		if (!state || !box || !allows(box.level, box.rules, "read")) {
			await hooked.terminate(new EventsError("forbidden", ENDED), { subscriptionId: hook.id });
			continue;
		}
		held.set(hook.id, { hook, box, quiet: state.paused || Boolean(box.error) });
	}
	return held;
}

/** A mail server that did not answer leaves the mailbox for a later run; one that refused the password marks it. */
export const failed =
	(env: Env, box: GrantedMailbox) =>
	async (error: unknown): Promise<void> => {
		if (!(error instanceof MailServerError)) return logFailure("watch_failed", error);
		if (error.fault === "refused") await needsReconnect(env, box, nowSeconds());
	};
