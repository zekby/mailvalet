// The MCP SDK's Events extension as Mailvalet serves it: one for the Worker's life, given to every request's server
// (src/mcp/server.ts). A Worker ends with its request, so each way of telling fits what a request can do: a poll reads the mail
// server while the agent waits; a webhook is fed by the watcher that runs every minute (src/events/watch.ts).
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { type EmitOnlyEventHandle, EventsError, EventsExtension, type WebhookSender } from "@modelcontextprotocol/server/ext/events";
import { type Env, nowSeconds } from "../core/env.ts";
import { logFailure } from "../core/logs.ts";
import type { State } from "../mcp/call.ts";
import { countCall } from "../guards/quota.ts";
import type { Caller } from "../tools/kit.ts";
import { HOOKS_MAX, hookStore, hooksHeld, keepRetry } from "./hooks.ts";
import { ARGS, callerOf, HOOKED, PAYLOAD, type Payload, principalOf, readableBox, RECEIVED } from "./model.ts";
import { NEXT_POLL_MS, receivedSince } from "./received.ts";
import { webhookSender } from "./sender.ts";

/** A webhook the agent does not ask for again ends after this long, and its mailbox is no longer watched. */
const HOOK_TTL_MS = 3_600_000;
/** A post that got no yes goes again after these waits, at the watcher's next run past each: four tries in about a quarter hour. */
const RETRY_MS = [30_000, 120_000, 600_000];
const POLL_PAGE = 100;

const WHAT = "New mail came into a folder of a mailbox this agent may read. It names the mail by id: read it with read_mail.";

export type Events = {
	extension: EventsExtension;
	hooked: EmitOnlyEventHandle<Payload>;
	/** The webhooks each event of the watcher's run may go to, by event id: what a grant shows differs by agent. */
	allowed: Map<string, Set<string>>;
	clock: () => number;
};

const built = new WeakMap<D1Database, Events>();

function principal(ctx: ServerContext): string | null {
	const info = ctx.http?.authInfo;
	const userId = info?.extra?.userId;
	return typeof userId === "string" && info?.clientId ? principalOf({ userId, clientId: info.clientId }) : null;
}

/**
 * Around `events/subscribe`, which makes a webhook or keeps one alive: the grant is read and the call counted first, so nothing is
 * posted to an address for an agent that may not read the mailbox.
 */
export const hookGate =
	(env: Env, caller: Caller, now: number, state: State): Parameters<McpServer["server"]["use"]>[1] =>
	async (request, ctx, next) => {
		readableBox(state, String((request.params as { arguments?: { mailbox?: unknown } } | undefined)?.arguments?.mailbox ?? ""));
		const over = await countCall(env, caller.userId, now);
		if (over) throw new EventsError("resourceExhausted", over);
		return next(request, ctx);
	};

/** The extension of this database's Worker, built at the first request. `clock` and `sender` are the tests' to replace. */
export function eventsFor(env: Env, clock: () => number = nowSeconds, sender: WebhookSender = webhookSender): Events {
	const known = built.get(env.DB);
	if (known) return known;
	const allowed = new Map<string, Set<string>>();
	const extension = new EventsExtension({
		getPrincipal: principal,
		webhookTtlMs: HOOK_TTL_MS,
		webhookSender: sender,
		webhookStore: hookStore(env, clock),
		webhookRetryDelaysMs: RETRY_MS,
		webhookRetryQueue: (redelivery) => keepRetry(env.DB, redelivery),
		defaultNextPollMs: NEXT_POLL_MS,
		onerror: (error) => logFailure("events_failed", error),
	});
	// No stream: one would hold a request open and ask the mail server for as long as the agent listens.
	extension.registerEvent(RECEIVED, {
		description: `${WHAT} Ask again from the cursor of the last answer.`,
		inputSchema: ARGS,
		payloadSchema: PAYLOAD,
		delivery: { push: false, webhook: false },
		check: (ctx, args, cursor) => receivedSince(env, callerOf(ctx.principal), clock(), args, cursor, Math.min(ctx.maxEvents ?? POLL_PAGE, POLL_PAGE)),
	});
	const hooked = extension.registerEvent(HOOKED, {
		emitOnly: true,
		// Nothing is kept to send again from: a webhook hears what comes while it lives.
		replay: false,
		description: `${WHAT} Posted to the agent's webhook within about a minute.`,
		inputSchema: ARGS,
		payloadSchema: PAYLOAD,
		delivery: { poll: false, push: false },
		// A new webhook only; the grant was read before it (`hookGate`).
		onSubscribe: async (ctx) => {
			if ((await hooksHeld(env.DB, callerOf(ctx.principal).userId, Date.now())) >= HOOKS_MAX) throw new EventsError("resourceExhausted", `This person's agents hold ${HOOKS_MAX} webhooks, the most there can be.`);
		},
		match: (ctx, event) => allowed.get(event.eventId ?? "")?.has(ctx.subscriptionId) === true,
	});
	const events = { extension, hooked, allowed, clock };
	built.set(env.DB, events);
	return events;
}
