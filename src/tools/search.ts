// search_mail: the newest mail a grant shows, narrowed by what the agent asks.
import * as z from "zod";
import { open, seal, tokenKey } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import type { Filter } from "../mail/model.ts";
import { lineOf } from "../text/clean.ts";
import { withoutInvisible } from "../text/invisible.ts";
import { fenceNote, newFence } from "../text/fence.ts";
import { boxTool, type Caller, Limit, lookUntil, Told, type View, WAIT, WHEN, WHEN_ABOUT, whenOf } from "./kit.ts";
import type { Taken } from "../core/shield.ts";
import { addressesShown, folderNamed, folderNameOf, hiddenWhy, needsHeaders, personOf, viewFilter, withheld } from "./view.ts";

const LIMIT_DEFAULT = 20;
const LIMIT_MAX = 50;
/** Mail the grant hides is taken out after the search, so more is read than asked for. */
const MARGIN = 2;
/** With nothing to show on a page of the server's, this many more of its pages are read before the answer is that nothing is there. */
const EMPTY_PAGES_MAX = 4;
/** The seal's context: a place in a search never opens as anything else (src/mail/files.ts, a mailbox password). */
const PLACE = "search-place";
const BAD_PLACE = "That `offset` is not a `next_offset` of this agent's search in this mailbox. Search again without it.";
const TOO_WIDE = "The mailbox is too large to check all of it for this search: newer or more matches may exist. Name a `folder`, or set `before` to look further back.";
const UNCHECKED = "Mailvalet checks a limited number of senders in one call: more matches are not checked yet. Search again with `next_offset` to go on.";

const FOUND = z.strictObject({
	mail: z.string(),
	thread: z.string(),
	from: z.string().optional(),
	to: z.array(z.string()),
	subject: z.string(),
	received_at: z.string(),
	preview: z.string().optional().describe("Left out where the mail's text is not yet checked: read_mail reads it"),
	unread: z.boolean(),
	flagged: z.boolean(),
	has_attachment: z.boolean(),
	folder: z.string().optional(),
});

/**
 * Where a search goes on, sealed: the place counts mail the grant hides too, so as a number it would tell an agent how much
 * hidden mail lies between the mails it sees. p: the place, u: person, c: agent, m: mailbox.
 */
type Place = { p: string; u: string; c: string; m: string; revision: string };

const placeAfter = async (env: Env, caller: Caller, box: View["box"], position: number): Promise<string> =>
	seal(await tokenKey(env.TOKEN_KEY), JSON.stringify({ p: String(position).padStart(16, "0"), u: caller.userId, c: caller.clientId, m: box.id, revision: box.revision } satisfies Place), PLACE);

async function placeOf(env: Env, caller: Caller, box: View["box"], offset: string | undefined): Promise<number> {
	if (offset === undefined) return 0;
	try {
		const place = JSON.parse(await open(await tokenKey(env.TOKEN_KEY), offset, PLACE)) as Place;
		if (place.u === caller.userId && place.c === caller.clientId && place.m === box.id && place.revision === box.revision && /^\d{16}$/.test(place.p)) return Number(place.p);
	} catch {
		// Not a place of ours: refused below.
	}
	throw new Limit(BAD_PLACE);
}

export const searchMail = boxTool({
	name: "search_mail",
	title: "Search mail",
	description: "Finds mail, newest first, with a summary of each. Sign-in mail shows only where the grant opens it.",
	need: "read",
	access: "read",
	destructive: false,
	openWorld: false,
	input: {
		query: z.string().max(200).optional().describe("Words anywhere in the mail"),
		from: z.string().max(254).optional().describe("Sender's address, domain or name"),
		to: z.string().max(254).optional().describe("An address in To or Cc"),
		subject: z.string().max(200).optional(),
		folder: z.string().max(200).optional().describe("A folder name from list_mailboxes"),
		since: WHEN.optional().describe(WHEN_ABOUT),
		before: WHEN.optional().describe(WHEN_ABOUT),
		unread: z.boolean().optional(),
		flagged: z.boolean().optional(),
		has_attachment: z.boolean().optional(),
		limit: z.number().int().min(1).max(LIMIT_MAX).default(LIMIT_DEFAULT),
		offset: z.string().max(2048).optional().describe("`next_offset` of the answer before"),
		wait_seconds: WAIT.optional().describe("With no match yet, how long to wait for one to arrive"),
	},
	output: {
		mails: z.array(FOUND),
		next_offset: z.string().optional(),
		incomplete: z.boolean().optional(),
		note: z.string().optional(),
	},
	run: async (ctx, args) => {
		const started = Math.floor(Date.now() / 1000);
		const { env, caller, server } = ctx;
		const mail = await server.shape();
		const asked: Filter[] = [];
		if (args.query) asked.push({ text: args.query });
		if (args.from) asked.push({ from: args.from });
		if (args.to) asked.push({ operator: "OR", conditions: [{ to: args.to }, { cc: args.to }] });
		if (args.subject) asked.push({ subject: args.subject });
		if (args.folder) asked.push({ inMailbox: folderNamed(mail, ctx.box.rules, args.folder).id });
		if (args.since) asked.push({ after: whenOf(args.since) });
		if (args.before) asked.push({ before: whenOf(args.before) });
		if (args.unread !== undefined) asked.push(args.unread ? { notKeyword: "$seen" } : { hasKeyword: "$seen" });
		if (args.flagged !== undefined) asked.push(args.flagged ? { hasKeyword: "$flagged" } : { notKeyword: "$flagged" });
		if (args.has_attachment !== undefined) asked.push({ hasAttachment: args.has_attachment });
		const start = await placeOf(env, caller, ctx.box, args.offset);
		// One look: the server's pages from `start` on, until one holds mail the grant shows. Mail it hides is no match. Under a sender
		// rule a page holds no more than the call can still check: with no room left the look stops there, `spent`, page cut short.
		const once = async (view: View) => {
			const { rules } = view.box;
			const withHeaders = needsHeaders(rules);
			const room = (): number => (withHeaders ? ctx.room() : Number.POSITIVE_INFINITY);
			let position = start;
			for (let pages = 0; ; pages += 1) {
				const got = await server.search({ filter: viewFilter(rules, mail.folders, view.now, asked), limit: Math.min(args.limit * MARGIN, room()), position, withHeaders });
				const why = new Map(got.mails.map((one) => [one, hiddenWhy(rules, one, mail.folders, view.now, env.MAIL_FROM)]));
				const shown = got.mails.filter((one) => why.get(one) === null);
				const page = shown.slice(0, args.limit);
				// Where the next page starts: after the last mail of this page in the server's own order.
				const last = page.at(-1);
				const passed = last ? got.mails.indexOf(last) + 1 : got.mails.length;
				// Counted only up to where the next page starts: the mail after it is met again there.
				for (const one of got.mails.slice(0, passed)) withheld(ctx.shield, why.get(one) ?? null, one.id);
				const next = position + passed;
				const more = next < got.total;
				const spent = more && page.length < args.limit && room() < 1;
				if (page.length > 0 || !more || spent || got.mails.length === 0 || pages >= EMPTY_PAGES_MAX) return { page, rules, partial: got.partial, spent, next: (page.length > 0 || spent) && more ? next : null };
				position = next;
			}
		};
		// No wait past the room: mail that comes after could not be checked.
		const found = await lookUntil(ctx, args.wait_seconds ?? 0, once, (one) => one.page.length > 0 || one.spent || ctx.room() < 1);
		const { rules } = found;
		const at = ctx.now + Math.max(0, Math.floor(Date.now() / 1000) - started);
		const page = found.page.filter((one) => {
			const why = hiddenWhy(rules, one, mail.folders, at, env.MAIL_FROM);
			withheld(ctx.shield, why, one.id);
			return why === null;
		});
		// A preview is the sender's words, like a body: the same fence and cleaning as read_mail.
		const fence = newFence();
		const notes = [...(found.partial ? [TOO_WIDE] : []), ...(found.spent ? [UNCHECKED] : []), ...(page.length > 0 ? [fenceNote(fence.mark)] : [])];
		const answer = {
			mails: page.map((one) => {
				const taken: Taken = new Set();
				const from = personOf(one.from?.[0], taken);
				const folder = folderNameOf(one, mail, rules);
				const row = {
					mail: one.id,
					thread: one.threadId,
					...(from ? { from } : {}),
					to: addressesShown(one.to, taken),
					subject: lineOf(one.subject ?? "", taken),
					received_at: one.receivedAt,
					...(one.bodyHolds === false ? {} : { preview: fence.wrap(withoutInvisible(one.preview ?? "", taken)) }),
					unread: one.keywords.$seen !== true,
					flagged: one.keywords.$flagged === true,
					has_attachment: one.hasAttachment,
					...(folder ? { folder } : {}),
				};
				ctx.shield.addTaken(taken, one.id);
				return row;
			}),
			// Only with mail to show, or matches left unchecked: else a place to go on from after an empty page would say that hidden mail matched.
			...(found.next === null || (page.length === 0 && !found.spent) ? {} : { next_offset: await placeAfter(env, caller, ctx.box, found.next) }),
			...(found.partial || found.spent ? { incomplete: true } : {}),
			...(notes.length > 0 ? { note: notes.join(" ") } : {}),
		};
		return new Told(answer, { count: page.length });
	},
});
