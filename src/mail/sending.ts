// Sending a draft that is still a draft: read back from the mail server, so what leaves is what is in Drafts now and the rules are
// checked against the mail itself. The tool runs this, and so does the panel when the person says yes to a waiting send.
import type { Rules } from "../grants/rules.ts";
import { addressesOf, type Folder, folderOfRole, type MailFull, type Shape } from "./model.ts";
import type { MailServer, Sent } from "./server.ts";
import { needsHeaders, readable } from "../tools/view.ts";

export type Sendable = { mail: MailFull; from: string; recipients: string[]; identityId: string | null; draftsId: string; sentId: string | null };

export const NO_SENDER = "The draft's From is not an address of this mailbox.";
export const DRAFT_GONE = "This draft is no longer in Drafts: it was sent, removed or changed by the person. Write it again with draft_mail.";

/** The draft as it is on the server now; null when it is no longer a draft in Drafts. */
export async function sendableOf(server: MailServer, shape: Shape, emailId: string): Promise<Sendable | null> {
	const draftsId = folderOfRole(shape.folders, "drafts")?.id;
	const [mail] = await server.fulls([emailId], false);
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

export async function sendNow(server: MailServer, draft: Sendable & { identityId: string }): Promise<Sent> {
	return server.send({ mailId: draft.mail.id, identityId: draft.identityId, draftsId: draft.draftsId, sentId: draft.sentId });
}

/** What is said of a mail that left to some of its recipients only. It names no address: it is kept in the record. */
export const someRefused = (refused: number, all: number): string => `The mail server refused ${refused} of the ${all} recipients. The mail went to the others.`;

/**
 * The people of the mail a draft answers, when the agent can still read that mail: who a reply-only grant may write to. Under
 * `senderOnly`, its one From only, and only when the mail server passed that sender's DMARC: a Reply-To or Cc widens nothing.
 */
export async function answeredOf(server: MailServer, rules: Rules, folders: readonly Folder[], now: number, replyTo: string | null, ownSender: string | undefined): Promise<string[] | null> {
	if (!replyTo) return null;
	const senderOnly = rules.send?.senderOnly === true;
	const [original] = await server.heads([replyTo], senderOnly || needsHeaders(rules));
	if (!original || !readable(rules, original, folders, now, ownSender)) return null;
	if (senderOnly) return original.verified === true && original.from?.length === 1 ? addressesOf(original.from) : null;
	return addressesOf(original.from, original.replyTo, original.to, original.cc);
}
