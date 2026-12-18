// The watcher: every minute (wrangler.jsonc `triggers`) it looks into each folder some webhook listens to, once for all of them,
// and posts what came to the webhooks whose grant shows it. A webhook whose agent lost the mailbox ends (held.ts), and one whose
// person paused the agents hears nothing: no new mail, and no post that waits to go again (retry.ts).
import { rememberCall, shielded } from "../mcp/activity.ts";
import type { Env } from "../core/env.ts";
import { Tally } from "../core/shield.ts";
import { withServer } from "../mailboxes/open.ts";
import { Limit } from "../tools/kit.ts";
import { folderNamed, needsHeaders } from "../tools/view.ts";
import { eventsFor } from "./events.ts";
import { failed, type Held, heldNow } from "./held.ts";
import { argumentsOf, liveHooks } from "./hooks.ts";
import { eventsOf, HOOKED, INBOX } from "./model.ts";
import { retries } from "./retry.ts";
import { newsWithin } from "./room.ts";

/** Mailboxes looked into in one run. */
export const MAILBOXES_A_RUN = 20;
/**
 * Mailboxes looked into at once. One after another, a few slow mail servers would carry the run past its minute and into the next
 * run, which reads the same cursors. Four stays under the six connections a Worker holds open at a time.
 */
const AT_ONCE = 4;
const PAGE = 100;
/** The posts of a run are waited for this long, inside the minute before the next. */
const SETTLE_MS = 40_000;
const MINUTE_SECONDS = 60;

/** A webhook that hears now, and the folder it listens to. */
type Listener = Held & { asked: string };
/** A list of ids as one bound value. */
const NOT_IN = "NOT IN (SELECT value FROM json_each(?1))";

/** A mailbox's folders in the order of this run: another comes first each minute. */
export function foldersInTurn(folderIds: readonly string[], now: number): string[] {
	const sorted = [...folderIds].sort();
	const start = Math.floor(now / MINUTE_SECONDS) % Math.max(sorted.length, 1);
	return [...sorted.slice(start), ...sorted.slice(0, start)];
}

/**
 * One mailbox: looks into each listened folder and emits what came, each event open to the webhooks whose grant shows the mail.
 * Folders whose mail is checked for a sender rule share what the run can check: each in turn takes an even part of what is left,
 * so a folder with much new mail leaves the others theirs, and one past the room keeps its cursor for the next run.
 */
async function look(env: Env, listeners: Listener[], cursors: Map<string, string>, now: number): Promise<void> {
	const { hooked, allowed } = eventsFor(env);
	const first = listeners[0] as Listener;
	await withServer(env, first.box, async (server, room) => {
		const shape = await server.shape();
		const byFolder = new Map<string, Listener[]>();
		for (const one of listeners) {
			try {
				const id = folderNamed(shape, one.box.rules, one.asked).id;
				byFolder.set(id, [...(byFolder.get(id) ?? []), one]);
			} catch (error) {
				// The folder left the mailbox or the grant: this webhook hears nothing from it.
				if (!(error instanceof Limit)) throw error;
			}
		}
		const withHeaders = (folderId: string): boolean => (byFolder.get(folderId) ?? []).some((one) => needsHeaders(one.box.rules));
		const order = foldersInTurn([...byFolder.keys()], now);
		let sharing = order.filter(withHeaders).length;
		for (const folderId of order) {
			const heard = byFolder.get(folderId) as Listener[];
			const checked = withHeaders(folderId);
			const share = checked ? Math.ceil(room() / sharing) : PAGE;
			if (checked) sharing -= 1;
			const came = await newsWithin(server, folderId, cursors.get(`${first.box.id} ${folderId}`) ?? null, PAGE, share);
			const heads = await server.heads(came.ids, checked);
			const started = Date.now();
			const seen = heard.map((one) => {
				const shield = new Tally();
				return { one, shield, events: eventsOf(one.box, shape, came.ids, heads, now, env.MAIL_FROM, shield) };
			});
			for (const { one, events } of seen) for (const event of events) allowed.set(event.eventId, (allowed.get(event.eventId) ?? new Set()).add(one.hook.id));
			const all = new Map(seen.flatMap(({ events }) => events).map((event) => [event.eventId, event]));
			for (const event of all.values()) await hooked.emit(event);
			await env.DB.prepare("INSERT INTO watch (mailbox_id, folder_id, cursor) VALUES (?1, ?2, ?3) ON CONFLICT (mailbox_id, folder_id) DO UPDATE SET cursor = ?3").bind(first.box.id, folderId, came.cursor).run();
			for (const { one, shield, events } of seen) {
				if (events.length === 0) continue;
				const detail = shielded({ mails: events.map((event) => event.data.mail), count: events.length }, shield.shield());
				await rememberCall(env.DB, { userId: one.hook.userId, clientId: one.hook.clientId, mailboxId: one.box.id, tool: HOOKED, outcome: "done", note: null, detail, at: now, ms: Date.now() - started });
			}
		}
		await env.DB.prepare(`DELETE FROM watch WHERE mailbox_id = ?2 AND folder_id ${NOT_IN}`).bind(JSON.stringify([...byFolder.keys()]), first.box.id).run();
	});
}

/** The webhooks that hear now, by mailbox, each with the folder it listens to. */
async function listeners(env: Env, held: ReadonlyMap<string, Held>): Promise<Map<string, Listener[]>> {
	const byMailbox = new Map<string, Listener[]>();
	for (const one of held.values()) {
		if (one.quiet) continue;
		const folder = (await argumentsOf(env, one.hook)).folder;
		byMailbox.set(one.box.id, [...(byMailbox.get(one.box.id) ?? []), { ...one, asked: typeof folder === "string" ? folder : INBOX }]);
	}
	return byMailbox;
}

/**
 * The mailboxes of this run: all of them when they fit, else a window that moves on every minute. A mailbox gets its turn
 * whether or not its mail server answered the last time, so ones that stay unreachable cannot keep the others waiting.
 */
export function turnOf(mailboxIds: readonly string[], now: number): string[] {
	const sorted = [...mailboxIds].sort();
	if (sorted.length <= MAILBOXES_A_RUN) return sorted;
	const start = (Math.floor(now / MINUTE_SECONDS) * MAILBOXES_A_RUN) % sorted.length;
	return Array.from({ length: MAILBOXES_A_RUN }, (_, index) => sorted[(start + index) % sorted.length] as string);
}

export async function watch(env: Env, now: number): Promise<void> {
	const { extension, allowed } = eventsFor(env);
	const held = await heldNow(env, await liveHooks(env.DB, HOOKED, Date.now()), now);
	await retries(env, held, now);
	const heard = await listeners(env, held);
	// A folder no webhook hears now is forgotten: one that listens later starts from then, and hears nothing of the time between.
	await env.DB.prepare(`DELETE FROM watch WHERE mailbox_id ${NOT_IN}`).bind(JSON.stringify([...heard.keys()])).run();
	if (heard.size > 0) {
		const { results } = await env.DB.prepare("SELECT mailbox_id AS mailboxId, folder_id AS folderId, cursor FROM watch").all<{ mailboxId: string; folderId: string; cursor: string }>();
		const cursors = new Map(results.map((row) => [`${row.mailboxId} ${row.folderId}`, row.cursor]));
		const turn = turnOf([...heard.keys()], now);
		for (let from = 0; from < turn.length; from += AT_ONCE) {
			await Promise.all(turn.slice(from, from + AT_ONCE).map((mailboxId) => {
				const listening = heard.get(mailboxId) as Listener[];
				return look(env, listening, cursors, now).catch(failed(env, (listening[0] as Listener).box));
			}));
		}
	}
	await extension.settled({ signal: AbortSignal.timeout(SETTLE_MS) }).catch(() => undefined);
	allowed.clear();
}
