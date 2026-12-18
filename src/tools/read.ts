// read_mail: one mail, or its whole conversation, as plain text inside a fence the sender cannot close.
import * as z from "zod";
import type { Taken } from "../core/shield.ts";
import type { MailFull } from "../mail/model.ts";
import { lineOf, textOfPart } from "../text/clean.ts";
import { type Fence, fenceNote, newFence } from "../text/fence.ts";
import { boxTool, Limit, MAIL, NO_MAIL, OFFSET, Told } from "./kit.ts";
import { addressesShown, fileNames, folderNameOf, hiddenWhy, needsHeaders, personOf, withheld } from "./view.ts";

const CHARS_DEFAULT = 20_000;
const CHARS_MAX = 50_000;
const THREAD_MAX = 20;
/** How far around the asked mail a long conversation is looked through for mail the grant shows. */
const THREAD_LOOK = 200;
const THREAD_CUT = `The conversation is longer than one answer: this is ${THREAD_MAX} of its mails, around the one asked for.`;
const THREAD_UNCHECKED = "Mailvalet checks a limited number of senders in one call: the conversation may hold more mail than this. search_mail finds it.";

const READ = z.strictObject({
	mail: z.string(),
	from: z.string().optional(),
	to: z.array(z.string()),
	cc: z.array(z.string()),
	subject: z.string(),
	received_at: z.string(),
	unread: z.boolean(),
	flagged: z.boolean(),
	folder: z.string().optional(),
	body: z.string(),
	next_offset: z.number().optional(),
	truncated: z.boolean().optional().describe("Longer than Mailvalet reads: the rest cannot be read"),
	attachments: z.array(z.strictObject({ file: z.string(), type: z.string(), bytes: z.number() })),
});

const isTruncated = (mail: MailFull, parts: readonly MailFull["textBody"][number][]): boolean =>
	parts.some((one) => Boolean(one.partId && mail.bodyValues[one.partId]?.isTruncated));

function renderedOf(mail: MailFull, taken?: Taken): { text: string; truncated: boolean } {
	const render = (parts: MailFull["textBody"]): string =>
		parts
			.map((part) => {
				const value = part.partId ? mail.bodyValues[part.partId]?.value : undefined;
				return value === undefined ? "" : textOfPart(value, part.type, taken);
			})
			.filter(Boolean)
			.join("\n\n");
	const plain = render(mail.textBody);
	if (plain) return { text: plain, truncated: isTruncated(mail, mail.textBody) };
	const htmlParts = mail.htmlBody ?? [];
	const html = render(htmlParts);
	if (html) return { text: html, truncated: isTruncated(mail, htmlParts) };
	return { text: "", truncated: isTruncated(mail, mail.textBody) || isTruncated(mail, htmlParts) };
}

/** The mail's text: its plain part, or its HTML part made plain, with what the sender hid left out. */
export const bodyOf = (mail: MailFull, taken?: Taken): string => renderedOf(mail, taken).text;

/** Whether the mail's text is longer than the server gave, so what was read is not all of it. */
export const bodyCut = (mail: MailFull): boolean => renderedOf(mail).truncated;

/** One mail for the agent: at most `chars` of its body from `offset`, and where the rest starts. `folder`: the one the grant shows it in. */
function shown(mail: MailFull, folder: string | null, fence: Fence, offset: number, chars: number, taken: Taken): z.infer<typeof READ> {
	const { text: body, truncated } = renderedOf(mail, taken);
	const part = body.slice(offset, offset + chars);
	const rest = offset + part.length < body.length;
	const from = personOf(mail.from?.[0], taken);
	const names = fileNames(mail, taken);
	return {
		mail: mail.id,
		...(from ? { from } : {}),
		to: addressesShown(mail.to, taken),
		cc: addressesShown(mail.cc, taken),
		subject: lineOf(mail.subject ?? "", taken),
		received_at: mail.receivedAt,
		unread: mail.keywords.$seen !== true,
		flagged: mail.keywords.$flagged === true,
		...(folder ? { folder } : {}),
		body: fence.wrap(part),
		...(rest ? { next_offset: offset + part.length } : {}),
		...(truncated ? { truncated: true } : {}),
		attachments: mail.attachments.map((file, index) => ({ file: names[index] as string, type: file.type, bytes: file.size })),
	};
}

/** At most `size` ids of a conversation, the newest ones that still hold the asked mail. */
export function windowOf(all: readonly string[], asked: string, size: number = THREAD_MAX): string[] {
	const at = Math.max(0, all.indexOf(asked));
	const start = Math.min(at, Math.max(0, all.length - size));
	return all.slice(start, start + size);
}

export const readMail = boxTool({
	name: "read_mail",
	title: "Read mail",
	description: "One mail as plain text, or with `with_thread` its whole conversation, oldest first. Lists attached files. Does not mark it read.",
	need: "read",
	access: "read",
	destructive: false,
	openWorld: false,
	input: {
		mail: MAIL.describe("A `mail` id from search_mail"),
		with_thread: z.boolean().optional(),
		offset: OFFSET,
		max_chars: z.number().int().min(1000).max(CHARS_MAX).default(CHARS_DEFAULT).describe("Shared by the mails of a conversation"),
	},
	output: { mails: z.array(READ), thread_cut: z.boolean().optional(), note: z.string() },
	run: async ({ env, box, server, now, shield, room }, args) => {
		const mail = await server.shape();
		const withHeaders = needsHeaders(box.rules);
		// A mail the grant hides is counted for the record as it is left out.
		const sees = <M extends Parameters<typeof hiddenWhy>[1]>(one: M): boolean => {
			const why = hiddenWhy(box.rules, one, mail.folders, now, env.MAIL_FROM);
			withheld(shield, why, one.id);
			return why === null;
		};
		const [first] = await server.heads([args.mail], withHeaders);
		if (!first) throw new Limit(NO_MAIL);
		if (!sees(first)) throw new Limit(NO_MAIL, null, "mail");
		let ids = [first.id];
		let cut = false;
		if (args.with_thread) {
			const all = await server.threadMailIds(first.threadId, first);
			ids = all;
			if (all.length > THREAD_MAX) {
				// Which mails count is decided among those the grant shows, so a hidden mail neither takes a place nor is told of.
				const near = windowOf(all, first.id, THREAD_LOOK);
				const open = new Set((await server.heads(near, withHeaders)).filter(sees).map((one) => one.id));
				const shownIds = near.filter((id) => open.has(id));
				ids = windowOf(shownIds, first.id);
				cut = shownIds.length > ids.length;
			}
		}
		const whole = (await server.fulls(ids, withHeaders)).filter(sees);
		if (!whole.some((one) => one.id === first.id)) throw new Limit(NO_MAIL);
		const order = new Map(ids.map((id, index) => [id, index]));
		whole.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
		const fence = newFence();
		const each = Math.max(1000, Math.floor(args.max_chars / Math.max(1, whole.length)));
		const mails = whole.map((one) => {
			const taken: Taken = new Set();
			const read = shown(one, folderNameOf(one, mail, box.rules), fence, args.with_thread ? 0 : (args.offset ?? 0), each, taken);
			shield.addTaken(taken, one.id);
			return read;
		});
		// The asked mail is checked first; past the call's room the conversation's other mail is unverified and left out.
		const unchecked = args.with_thread === true && withHeaders && room() < 1;
		const note = [...(cut ? [THREAD_CUT] : []), ...(unchecked ? [THREAD_UNCHECKED] : []), fenceNote(fence.mark)].join(" ");
		return new Told({ mails, ...(cut ? { thread_cut: true } : {}), note }, { mails: whole.map((one) => one.id), count: whole.length });
	},
});
