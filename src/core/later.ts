import { tryGetContext } from "hono/context-storage";

/** Lets `work` finish after the answer is sent while a request is being answered; outside one (tests, scripts) waits for it. */
export async function later(work: Promise<unknown>): Promise<void> {
	let ctx: { waitUntil: (promise: Promise<unknown>) => void } | null = null;
	try {
		ctx = tryGetContext()?.executionCtx ?? null;
	} catch {
		// Hono throws when the request came without an execution context.
		ctx = null;
	}
	if (ctx) ctx.waitUntil(work);
	else await work;
}
