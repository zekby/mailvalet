// An agent inbox's mail server: its landing mailbox's, as the inbox sees it. Every reader of an inbox (the tools, events, webhooks,
// file links, a waiting send's yes, the panel's draft preview) reaches its mail through this view.
//
// - Folders: the inbox's folder is its Inbox (the landing inbox loses that role); beside it only Drafts, Sent, Trash and Junk.
// - Addresses: only the inbox's own. Sending goes through the carrier (carriers/carrier.ts), never as the landing mailbox.
// - Mail: read with its headers, and marked by the stamp (stamp.ts): `stamped` and, from the stamp, `verified`. Nothing is taken
//   out of an answer here, so a search's places stay the server's own (src/tools/search.ts); the grant's gate leaves out each mail
//   whose stamp does not hold (`outside` in src/tools/view.ts). A drafted mail has no stamp and needs none: drafts are found by id
//   and the `draft` table (src/mail/sending.ts), never through the reading gate.
// - A head (`search`, `heads`) is checked by its headers only, so its body is not known to hold: `bodyHolds` false, and the
//   server's preview of that body is never shown. A whole mail (`fulls`) has its body read and checked against the stamp's
//   digest, one mail at a time, so a changed text or file does not hold.
import { type Folder, type MailFull, type MailHead, senderName, type Shape } from "../mail/model.ts";
import { MailServerError, type MailServer } from "../mail/server.ts";
import { blockEnd } from "../mail/headers.ts";
import { type Carrier, GATE_IDENTITY } from "./carriers/carrier.ts";
import { GATE_BYTES_MAX } from "./limits.ts";
import { bodyDigest, type Stamped, stampOf } from "./stamp.ts";

export type Inbox = { id: string; address: string; name: string; folderId: string | null };

const KEPT_ROLES = ["drafts", "sent", "trash", "junk"];
/** A landing server may write a mail's line endings as CRLF, which can make it up to twice the size the gate wrote. */
const RAW_BYTES_MAX = GATE_BYTES_MAX * 2;
export const INBOX_NAME = "Inbox";

function foldersOf(all: readonly Folder[], folderId: string | null): Folder[] {
	return all.flatMap((folder): Folder[] => {
		if (folder.id === folderId) return [{ id: folder.id, name: INBOX_NAME, role: "inbox", parentId: null }];
		return KEPT_ROLES.includes(folder.role ?? "") ? [{ ...folder, parentId: null }] : [];
	});
}

export function gateView(server: MailServer, inbox: Inbox, key: CryptoKey, carrier: Carrier | null): MailServer {
	let kept: Promise<Shape> | null = null;
	const name = inbox.name === inbox.address ? "" : (senderName(inbox.name) ?? "");
	const shape = (): Promise<Shape> =>
		(kept ??= server.shape().then((all) => ({ folders: foldersOf(all.folders, inbox.folderId), identities: [{ id: GATE_IDENTITY, email: inbox.address, name }] })));

	const marked = async <M extends MailHead>(mail: M): Promise<{ mail: M; stamp: Stamped | null }> => {
		const stamp = await stampOf(key, inbox.id, mail.headers);
		return { mail: { ...mail, stamped: stamp !== null, verified: stamp?.dmarc === true, bodyHolds: false }, stamp };
	};
	const head = async <M extends MailHead>(mail: M): Promise<M> => (await marked(mail)).mail;
	/** A whole mail's stamp holds only for the body it was given with. */
	const whole = async (mail: MailFull): Promise<MailFull> => {
		const { mail: seen, stamp } = await marked(mail);
		if (!stamp) return seen;
		const bytes = await server.raw(mail.id, RAW_BYTES_MAX).catch((error: unknown) => {
			if (error instanceof MailServerError && error.type === "tooLarge") return null;
			throw error;
		});
		const holds = bytes !== null && bodyDigest(bytes.subarray(blockEnd(bytes).body)) === stamp.body;
		return holds ? { ...seen, bodyHolds: true } : { ...seen, stamped: false, verified: false };
	};
	/** One at a time: each whole mail is held in memory while its body is checked. */
	const wholes = async (mails: readonly MailFull[]): Promise<MailFull[]> => {
		const checked: MailFull[] = [];
		for (const mail of mails) checked.push(await whole(mail));
		return checked;
	};

	return {
		shape,
		// A folder's counts are of all its mail, stamped or not: they would tell what the inbox's agents may not see.
		counts: async () => ({}),
		search: async (query) => {
			const found = await server.search({ ...query, withHeaders: true });
			return { ...found, mails: await Promise.all(found.mails.map(head)) };
		},
		heads: async (ids) => Promise.all((await server.heads(ids, true)).map(head)),
		fulls: async (ids, _withHeaders, withHtml) => wholes(await server.fulls(ids, true, withHtml)),
		news: (folderId, cursor, max) => server.news(folderId, cursor, max),
		threadMailIds: (threadId, seed) => server.threadMailIds(threadId, seed),
		download: (blobId, name, type, max) => server.download(blobId, name, type, max),
		createDraft: (draft) => server.createDraft(draft),
		destroyMails: (ids) => server.destroyMails(ids),
		send: async (out) => {
			if (!carrier) throw new MailServerError("method", "This copy of Mailvalet sends no mail from agent inboxes.", "noCarrier");
			return carrier.send(server, out);
		},
		organize: (mails, mark, move) => server.organize(mails, mark, move),
		raw: (id, max) => server.raw(id, max),
		deliver: (folderId, bytes, seen) => server.deliver(folderId, bytes, seen),
		makeFolder: (name) => server.makeFolder(name),
		close: () => server.close(),
	};
}
