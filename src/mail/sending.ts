// Sending a draft that is still a draft: read back from the mail server, so what leaves is what is in Drafts now and the rules are
// checked against the mail itself. The tool runs this, and so does the panel when the person says yes to a waiting send.
import type { Env } from "../core/env.ts";
import { Said } from "../core/said.ts";
import { strangersOf } from "../grants/outreach.ts";
import { mailRefusal, noneRefusal, reachedRefusal } from "../grants/outreach-said.ts";
import { type Answers, type Rules, sendRefusal } from "../grants/rules.ts";
import type { GrantedMailbox } from "../grants/store.ts";
import { linksIn } from "../text/links.ts";
import { addressesOf, folderOfRole, type MailFull, senderName, type Shape } from "./model.ts";
import { type Reach, reachedOf, reachOf } from "./outreach.ts";
import type { MailServer, Sent } from "./server.ts";
import { needsHeaders, readable } from "../tools/view.ts";

export type Sendable = { mail: MailFull; from: string; recipients: string[]; identityId: string | null; draftsId: string; sentId: string | null };

export const NO_SENDER = "The draft's From is not an address of this mailbox.";
export const DRAFT_GONE = "This draft is no longer in Drafts: it was sent, removed or changed by the person. Write it again with draft_mail.";

/** The draft as it is on the server now, with its HTML when a link limit reads it; null when it is no longer a draft in Drafts. */
export async function sendableOf(server: MailServer, shape: Shape, emailId: string, box: GrantedMailbox): Promise<Sendable | null> {
	const draftsId = folderOfRole(shape.folders, "drafts")?.id;
	const [mail] = await server.fulls([emailId], false, box.outreach.links !== undefined);
	if (!mail || !draftsId || mail.mailboxIds[draftsId] !== true || mail.keywords.$draft !== true) return null;
	const from = (mail.from?.[0]?.email ?? "").toLowerCase();
	return {
		mail,
		from,
		recipients: addressesOf(mail.to, mail.cc, mail.bcc),
		identityId: shape.identities.find((identity) => identity.email === from)?.id ?? null,
		draftsId,
		sentId: folderOfRole(shape.folders, "sent")?.id ?? null,
	};
}

/** Sends the draft. Refused recipients come back once each, spelled as in `recipients`. */
export async function sendNow(server: MailServer, draft: Sendable & { identityId: string }): Promise<Sent> {
	const { refused } = await server.send({ mailId: draft.mail.id, identityId: draft.identityId, draftsId: draft.draftsId, sentId: draft.sentId });
	return { refused: [...new Set(refused.map((one) => one.toLowerCase()))] };
}

/** What is said of a mail that left to some of its recipients only. It names no address: it is kept in the record. */
export const someRefused = (refused: number, all: number): string => `The mail server refused ${refused} of the ${all} recipients. The mail went to the others.`;

/**
 * The people of the mail a draft answers, when the agent can still read that mail: who a reply-only grant may write to. A draft is
 * no mail to answer: an agent writes whom it likes on its own, and an agent inbox's lie in its landing mailbox's Drafts. Under
 * `senderOnly`, its one From only, and only when the mail server passed that sender's DMARC: a Reply-To or Cc widens nothing.
 */
export async function answeredOf(server: MailServer, rules: Rules, shape: Shape, now: number, replyTo: string | null, ownSender: string | undefined): Promise<Answers | null> {
	if (!replyTo) return null;
	const senderOnly = rules.send?.senderOnly === true;
	const [original] = await server.heads([replyTo], senderOnly || needsHeaders(rules));
	if (!original || original.keywords.$draft === true || !readable(rules, original, shape.folders, now, ownSender)) return null;
	const own = shape.identities.map((identity) => identity.email);
	const from = addressesOf(original.from);
	const received = from.length > 0 && !from.some((address) => own.includes(address));
	if (senderOnly) return original.verified === true && from.length === 1 ? { people: from, received } : null;
	return { people: addressesOf(original.from, original.replyTo, original.to, original.cc), received };
}

/** Submission sends the stored mail by id. Cleaning a name in memory cannot fix an old or changed draft. */
function fromRefusal(mail: MailFull): Said | null {
	if (mail.from?.length !== 1) return new Said("The draft needs one From address. Write it again with draft_mail.", null, "send_from");
	const name = mail.from[0]?.name ?? "";
	if (name !== "" && senderName(name) === null) return new Said("The draft has an unsafe From name. Write it again with draft_mail.", null, "send_from");
	return null;
}

/**
 * Whether a draft may leave now: the grant's send rules, the stored From and the mailbox's limits on outreach. Both ways a mail leaves ask this,
 * and take the slot (slots.ts) with the `reach` it answers. `sentToday`: the agent's sends that count toward its day.
 */
export async function checkSend(env: Env, server: MailServer, box: GrantedMailbox, clientId: string, shape: Shape, draft: Sendable, replyTo: string | null, sentToday: number, now: number): Promise<{ refusal: Said | null; reach: Reach }> {
	const own = shape.identities.map((identity) => identity.email);
	const out = { from: draft.from, recipients: draft.recipients, answered: await answeredOf(server, box.rules, shape, now, replyTo, env.MAIL_FROM) };
	const strangers = strangersOf(out, own, box.outreach);
	const reach = await reachOf(env, box, strangers);
	const refusal =
		sendRefusal(box.rules, out, own, sentToday) ??
		fromRefusal(draft.mail) ??
		noneRefusal(box.outreach, box.rules, strangers.length) ??
		mailRefusal(box.outreach, strangers.length, box.outreach.links === undefined ? 0 : linksIn(draft.mail)) ??
		reachedRefusal(box.outreach, box.rules, reach.contacts.length, await reachedOf(env.DB, box, clientId, reach, now), now);
	return { refusal, reach };
}
