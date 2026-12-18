// `mail.received` by poll: what came into a folder since the agent's cursor, read from the mail server while the agent waits. It
// is counted as a call, gated as a reading tool is, and written to the activity record when it gave something.
import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import { EventsError } from "@modelcontextprotocol/server/ext/events";
import { rememberCall, shielded } from "../mcp/activity.ts";
import { open, seal, tokenKey } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { Tally } from "../core/shield.ts";
import { MailServerError } from "../mail/server.ts";
import { needsReconnect } from "../mailboxes/reconnect.ts";
import { withServer } from "../mailboxes/open.ts";
import { stateOf } from "../mcp/call.ts";
import { countCall } from "../guards/quota.ts";
import { type Caller, Limit } from "../tools/kit.ts";
import { RECONNECT } from "../tools/mailboxes.ts";
import { folderNamed, needsHeaders } from "../tools/view.ts";
import { type Args, eventsOf, INBOX, type MailEvent, readableBox, RECEIVED } from "./model.ts";
import { newsWithin } from "./room.ts";

/** How often an agent that follows the hint asks: each poll is a call of the person's day (src/guards/quota.ts) and a look into their mail server. */
export const NEXT_POLL_MS = 120_000;
/** A mail server's own cursor is no longer than this; the sealed one an agent holds, no longer than CURSOR_MAX. */
const SERVER_CURSOR_MAX = 300;
const CURSOR_MAX = 2048;
/** The seal's context: a cursor never opens as anything else (src/core/crypto.ts). */
const CURSOR = "event-cursor";
const NO_CURSOR = "No such cursor.";

/**
 * The cursor an agent holds, sealed: the mail server's own (an IMAP folder's UIDVALIDITY and next UID, a JMAP state) would tell
 * how much mail came into the folder, the mail the grant hides too. Bound to the person, the agent, the mailbox and the folder.
 * c: the server's cursor, u: person, a: agent, m: mailbox, f: folder.
 */
type Sealed = { c: string; u: string; a: string; m: string; f: string };

async function sealCursor(env: Env, caller: Caller, mailboxId: string, folderId: string, cursor: string): Promise<string> {
	return seal(await tokenKey(env.TOKEN_KEY), JSON.stringify({ c: cursor, u: caller.userId, a: caller.clientId, m: mailboxId, f: folderId } satisfies Sealed), CURSOR);
}

async function cursorOf(env: Env, caller: Caller, mailboxId: string, folderId: string, sealed: string | null): Promise<string | null> {
	if (sealed === null) return null;
	if (sealed.length > CURSOR_MAX) throw new EventsError("invalidParams", NO_CURSOR);
	try {
		const held = JSON.parse(await open(await tokenKey(env.TOKEN_KEY), sealed, CURSOR)) as Sealed;
		if (held.u === caller.userId && held.a === caller.clientId && held.m === mailboxId && held.f === folderId && typeof held.c === "string" && held.c.length <= SERVER_CURSOR_MAX) return held.c;
	} catch {
		// Not a cursor of ours: refused below.
	}
	throw new EventsError("invalidParams", NO_CURSOR);
}

export type Polled = { events: MailEvent[]; cursor: string; hasMore: boolean; truncated: boolean; nextPollMs: number };

export async function receivedSince(env: Env, caller: Caller, now: number, args: Args, cursor: string | null, max: number): Promise<Polled> {
	const box = readableBox(await stateOf(env, caller, now), args.mailbox);
	const over = await countCall(env, caller.userId, now);
	if (over) throw new EventsError("resourceExhausted", over);
	if (cursor !== null && cursor.length > CURSOR_MAX) throw new EventsError("invalidParams", NO_CURSOR);
	const started = Date.now();
	try {
		return await withServer(env, box, async (server, room) => {
			const shape = await server.shape();
			const folder = folderNamed(shape, box.rules, args.folder ?? INBOX);
			const withHeaders = needsHeaders(box.rules);
			// Mail past what this poll can check for a sender rule stays for the next poll, told by `hasMore`.
			const came = await newsWithin(server, folder.id, await cursorOf(env, caller, box.id, folder.id, cursor), max, withHeaders ? room() : max);
			const shield = new Tally();
			const events = eventsOf(box, shape, came.ids, await server.heads(came.ids, withHeaders), now, env.MAIL_FROM, shield);
			if (events.length > 0) {
				const detail = shielded({ mails: events.map((event) => event.data.mail), count: events.length }, shield.shield());
				await rememberCall(env.DB, { ...caller, mailboxId: box.id, tool: RECEIVED, outcome: "done", note: null, detail, at: now, ms: Date.now() - started });
			}
			return { events, cursor: await sealCursor(env, caller, box.id, folder.id, came.cursor), hasMore: came.more, truncated: came.lost, nextPollMs: NEXT_POLL_MS };
		});
	} catch (error) {
		if (error instanceof Limit) throw new EventsError("invalidParams", error.whole);
		if (error instanceof EventsError) throw error;
		if (!(error instanceof MailServerError)) throw error;
		if (error.fault !== "refused") throw new ProtocolError(ProtocolErrorCode.InternalError, error.message);
		await needsReconnect(env, box, now);
		throw new EventsError("forbidden", RECONNECT);
	}
}
