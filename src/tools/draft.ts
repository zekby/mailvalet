// draft_mail: writes a mail into Drafts, where the person sees it and nothing has left. A new mail, an answer, or a mail passed on.
import * as z from "zod";
import { askOfDraft, dropWaiting } from "../asks/store.ts";
import { draftOf, forgetDraft, rememberDraft } from "../mail/drafts.ts";
import { allows, sendGate } from "../grants/rules.ts";
import { type Address, addressesOf, folderOfRole, type Identity, type MailFull, referencesOf } from "../mail/model.ts";
import { FORWARD_BYTES_MAX } from "../mail/server.ts";
import { lineOf } from "../text/clean.ts";
import { escapeHtml } from "../text/escape.ts";
import { htmlOfMarkdown, htmlOfText } from "../text/markdown.ts";
import { ADDRESS, type BoxCtx, boxTool, Limit, MAIL, NO_MAIL, Told } from "./kit.ts";
import { bodyOf } from "./read.ts";
import type { Taken } from "../core/shield.ts";
import { addressesShown, hiddenWhy, needsHeaders, personOf, withheld } from "./view.ts";

const RECIPIENTS_MAX = 50;
const BODY_MAX = 100_000;
/** How much of the mail it answers or passes on a draft carries. */
const QUOTE_MAX = 30_000;
const SUBJECT_MAX = 400;
export const NO_DRAFT = "No such draft of this agent. draft_mail writes one and gives its `draft` id.";
const BEING_SENT = "This draft is being sent or was answered by the person; it cannot be written again.";
const MOVED_WHILE_WRITING = "The person connected this mailbox again while the draft was written, so it cannot be sent from here. Write it again.";

const LIST = z.array(ADDRESS).max(RECIPIENTS_MAX);
const people = (addresses: readonly string[]): Address[] => [...new Set(addresses)].map((email) => ({ name: null, email }));
const prefixed = (prefix: string, pattern: RegExp, subject: string): string => (pattern.test(subject) ? subject : `${prefix} ${subject}`.trim()).slice(0, SUBJECT_MAX);

/** The identity a mail goes out as: the one asked for, else the one the answered mail was written to, else the mailbox's own address. */
function senderOf(identities: readonly Identity[], asked: string | undefined, original: MailFull | null, own: string): Identity {
	if (asked) {
		const found = identities.find((identity) => identity.email === asked);
		if (found) return found;
		throw new Limit("`from` is not an address of this mailbox.", `Its addresses: ${identities.map((identity) => identity.email).join(", ")}.`);
	}
	const written = original ? addressesOf(original.to, original.cc) : [];
	const found = identities.find((identity) => written.includes(identity.email)) ?? identities.find((identity) => identity.email === own.toLowerCase()) ?? identities[0];
	if (!found) throw new Limit("This mailbox has no address to send as.");
	return found;
}

/** Who an answer goes to: the sender (their Reply-To when set); for a mail the mailbox sent itself, the people it was written to. */
function answerTo(original: MailFull, own: readonly string[], all: boolean): { to: string[]; cc: string[] } {
	const sender = addressesOf(original.replyTo?.length ? original.replyTo : original.from);
	const mine = sender.every((address) => own.includes(address));
	const to = mine ? addressesOf(original.to) : sender;
	const others = all ? addressesOf(mine ? original.cc : [...(original.to ?? []), ...(original.cc ?? [])]) : [];
	return { to, cc: others.filter((address) => !own.includes(address) && !to.includes(address)) };
}

const headOf = (mail: MailFull, taken: Taken): string[] => [
	`From: ${personOf(mail.from?.[0], taken) ?? ""}`,
	`Date: ${mail.receivedAt}`,
	`Subject: ${lineOf(mail.subject ?? "", taken)}`,
	`To: ${addressesShown(mail.to, taken).join(", ")}`,
];

/** The answered or passed-on mail under the new text, as plain text and as HTML. Its text is the cleaned text agents read. */
function carried(original: MailFull, kind: "reply" | "forward", taken: Taken): { text: string; html: string } {
	const body = bodyOf(original, taken).slice(0, QUOTE_MAX);
	if (kind === "forward") {
		const head = ["---------- Forwarded message ----------", ...headOf(original, taken)].join("\n");
		return { text: `\n\n${head}\n\n${body}`, html: `<br><div>${htmlOfText(head)}<br><br>${htmlOfText(body)}</div>` };
	}
	const line = `On ${original.receivedAt}, ${personOf(original.from?.[0], taken) ?? "the sender"} wrote:`;
	const quoted = body
		.split("\n")
		.map((one) => `> ${one}`)
		.join("\n");
	return { text: `\n\n${line}\n${quoted}`, html: `<br><div>${escapeHtml(line)}</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${htmlOfText(body)}</blockquote>` };
}

/** The mail a draft answers or passes on, when this agent can read it. */
async function originalOf({ env, box, server, now, shield }: BoxCtx, id: string): Promise<MailFull> {
	const mail = await server.shape();
	const [whole] = await server.fulls([id], needsHeaders(box.rules));
	if (!whole) throw new Limit(NO_MAIL);
	const why = hiddenWhy(box.rules, whole, mail.folders, now, env.MAIL_FROM);
	withheld(shield, why, whole.id);
	if (why !== null) throw new Limit(NO_MAIL, null, "mail");
	return whole;
}

/** Removes the draft a new one replaces, when it is still this agent's draft in Drafts. */
async function replaced(ctx: BoxCtx, draftsId: string, oldId: string): Promise<void> {
	const [old] = await ctx.server.heads([oldId], false);
	if (old && old.mailboxIds[draftsId] === true && old.keywords.$draft === true) await ctx.server.destroyMails([oldId]);
	await dropWaiting(ctx.env.DB, ctx.box.id, oldId);
	await forgetDraft(ctx.env.DB, ctx.box.id, oldId);
}

export const draftMail = boxTool({
	name: "draft_mail",
	title: "Draft mail",
	description:
		"Writes a mail into Drafts: a new mail, an answer, a mail passed on with its files, or one of this agent's drafts written again. Nothing is sent.",
	need: "draft",
	access: "write",
	destructive: false,
	openWorld: false,
	input: {
		body: z.string().min(1).max(BODY_MAX).describe("The text, in Markdown"),
		to: LIST.optional().describe("With `reply_to`, leave out to answer the sender"),
		cc: LIST.optional(),
		bcc: LIST.optional(),
		subject: z.string().max(SUBJECT_MAX).optional().describe("With `reply_to` or `forward`, leave out to keep the mail's subject"),
		reply_to: MAIL.optional().describe("A `mail` id to answer"),
		reply_all: z.boolean().optional().describe("With `reply_to`: also to everyone the mail was written to"),
		forward: MAIL.optional().describe("A `mail` id to pass on with its files"),
		from: ADDRESS.optional().describe("One of the mailbox's addresses"),
		replace: z.string().max(200).optional().describe("A `draft` id of this agent to write again"),
	},
	output: { draft: z.string(), from: z.string(), to: z.array(z.string()), cc: z.array(z.string()), bcc: z.array(z.string()), subject: z.string(), note: z.string() },
	run: async (ctx, args) => {
		const { env, box, caller, server, now } = ctx;
		if (args.reply_to && args.forward) throw new Limit("Give `reply_to` or `forward`, not both.");
		if (args.replace) {
			if (!(await draftOf(env.DB, box.id, args.replace, caller.clientId))) throw new Limit(NO_DRAFT);
			const ask = await askOfDraft(env.DB, box.id, args.replace, caller.clientId);
			if (ask && ask.state !== "waiting") throw new Limit(BEING_SENT);
		}
		const mail = await server.shape();
		const draftsId = folderOfRole(mail.folders, "drafts")?.id;
		if (!draftsId) throw new Limit("This mailbox has no Drafts folder.");
		const originalId = args.reply_to ?? args.forward;
		const original = originalId ? await originalOf(ctx, originalId) : null;
		const carriedBytes = args.forward && original ? original.attachments.reduce((sum, file) => sum + file.size, 0) : 0;
		if (carriedBytes > FORWARD_BYTES_MAX) throw new Limit(`The files of this mail are ${carriedBytes} bytes together; a draft carries on up to ${FORWARD_BYTES_MAX}. Write the draft without \`forward\` and name the mail in its text.`);
		const from = senderOf(mail.identities, args.from, args.reply_to ? original : null, box.address);
		const own = mail.identities.map((identity) => identity.email);
		const answer = args.reply_to && original && !args.to ? answerTo(original, own, args.reply_all === true) : { to: [], cc: [] };
		const to = args.to ?? answer.to;
		const cc = args.cc ?? answer.cc;
		const bcc = args.bcc ?? [];
		if (to.length + cc.length + bcc.length === 0) throw new Limit("Give at least one recipient in `to`.");
		const kept = original?.subject ?? "";
		const subject = args.subject ?? (args.reply_to ? prefixed("Re:", /^re:/i, kept) : args.forward ? prefixed("Fwd:", /^(fwd?|fw):/i, kept) : "");
		if (!subject) throw new Limit("Give a `subject`.");
		const carriedTaken: Taken = new Set();
		const written: Taken = new Set();
		const under = original ? carried(original, args.reply_to ? "reply" : "forward", carriedTaken) : { text: "", html: "" };
		// A kept subject and the people of an answered mail are the sender's words: told as clean lines, written into the draft as they are.
		// Without an original they are the agent's own words, counted against the new draft.
		const headerTaken = original ? carriedTaken : written;
		const told = (list: readonly string[]): string[] => list.map((one) => lineOf(one, headerTaken));
		const shown = { to: told(to), cc: told(cc), subject: lineOf(subject, headerTaken) };
		if (original) ctx.shield.addTaken(carriedTaken, original.id);
		const html = htmlOfMarkdown(args.body, written) + under.html;
		const id = await server.createDraft({
			draftsId,
			from: { name: from.name || null, email: from.email },
			to: people(to),
			cc: people(cc),
			bcc: people(bcc),
			subject,
			text: args.body + under.text,
			html,
			inReplyTo: args.reply_to && original?.messageId ? original.messageId : null,
			references: args.reply_to && original ? referencesOf(original) : null,
			attachments: args.forward && original ? original.attachments.map((file) => ({ blobId: file.blobId, type: file.type, name: file.name })) : [],
		});
		ctx.shield.addTaken(written, id);
		if (!(await rememberDraft(env.DB, { mailboxId: box.id, emailId: id, userId: caller.userId, clientId: caller.clientId, replyTo: args.reply_to ?? null, createdAt: now }, box.authRevision))) throw new Limit(MOVED_WHILE_WRITING);
		if (args.replace) await replaced(ctx, draftsId, args.replace);
		const note = !allows(box.level, box.rules, "send")
			? "It is in Drafts for the person to read and send. This agent cannot send."
			: sendGate(box.level) === "run"
				? "send_mail with this `draft` sends it."
				: "send_mail with this `draft` asks the person to send it.";
		return new Told({ draft: id, from: from.email, ...shown, bcc, note }, { draft: id });
	},
});
