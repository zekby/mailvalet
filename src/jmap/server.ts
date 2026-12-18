// A mailbox over JMAP, as the tools use it (src/mail/server.ts).
import type { MailServer, Mark } from "../mail/server.ts";
import { type Conn, download } from "./client.ts";
import { deliver, makeFolder, raw } from "./deliver.ts";
import { fulls, heads, search, shape, threadMailIds } from "./mail.ts";
import { news } from "./news.ts";
import { createDraft, destroyMails, movePatch, patchMails, submit } from "./write.ts";

const MARKS: Record<Mark, Record<string, true | null>> = {
	read: { "keywords/$seen": true },
	unread: { "keywords/$seen": null },
	flagged: { "keywords/$flagged": true },
	unflagged: { "keywords/$flagged": null },
};

export function jmapServer(conn: Conn): MailServer {
	let kept: ReturnType<typeof shape> | null = null;
	return {
		shape: () => (kept ??= shape(conn)),
		counts: async () => (await (kept ??= shape(conn))).counts,
		search: (query) => search(conn, query),
		heads: (ids, withHeaders) => heads(conn, ids, withHeaders),
		fulls: (ids, withHeaders, withHtml) => fulls(conn, ids, withHeaders, withHtml),
		news: (folderId, cursor, max) => news(conn, folderId, cursor, max),
		threadMailIds: (threadId) => threadMailIds(conn, threadId),
		download: (blobId, name, type) => download(conn, blobId, name, type),
		createDraft: (draft) => createDraft(conn, draft),
		destroyMails: (ids) => destroyMails(conn, ids),
		// On success the same request moves it from Drafts to Sent and clears its draft mark. A server that takes the send takes all of it.
		send: async (out) => {
			await submit(conn, out.mailId, out.identityId, { draftsId: out.draftsId, sentId: out.sentId });
			return { refused: [] };
		},
		organize: async (mails, mark, move) => {
			const marked = mark ? MARKS[mark] : {};
			const patches = Object.fromEntries(mails.map((one) => [one.id, move ? { ...marked, ...movePatch(Object.keys(one.mailboxIds), move.to, move.visible) } : marked]));
			return { failed: await patchMails(conn, patches), renamed: {} };
		},
		raw: (id, max) => raw(conn, id, max),
		deliver: (folderId, bytes, seen) => deliver(conn, folderId, bytes, seen),
		makeFolder: (name) => makeFolder(conn, name),
		// Every JMAP call is its own request: nothing stays open.
		close: async () => {},
	};
}
