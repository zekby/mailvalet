// A mailbox over IMAP (reading, drafts, sorting) and SMTP (sending), as the tools use it (src/mail/server.ts). One IMAP connection
// serves one piece of work and is closed after it (src/imap/session.ts). The password goes to the two servers named at connect
// time, over TLS, and nowhere else.
import type { MailServer } from "../mail/server.ts";
import { faultOf } from "./fault.ts";
import { search } from "./find.ts";
import type { ImapLogin } from "./login.ts";
import { news } from "./news.ts";
import { counts, fileOf, fulls, heads, threadMailIds } from "./read.ts";
import { imapSession } from "./session.ts";
import { createDraft, deliver, destroyMails, makeFolder, organize, raw, send } from "./write.ts";

export { checkSending } from "./smtp.ts";

/** `work`, with what the libraries throw turned into the faults the tools know. */
function guarded<A extends unknown[], T>(work: (...args: A) => Promise<T>): (...args: A) => Promise<T> {
	return async (...args) => {
		try {
			return await work(...args);
		} catch (error) {
			throw faultOf(error);
		}
	};
}

export function imapServer(login: ImapLogin): MailServer {
	const session = imapSession(login);
	return {
		shape: guarded(() => session.shape()),
		counts: guarded(() => counts(session)),
		search: guarded((query) => search(session, query)),
		heads: guarded((ids, withHeaders) => heads(session, ids, withHeaders)),
		fulls: guarded((ids, withHeaders, withHtml) => fulls(session, ids, withHeaders, withHtml)),
		news: guarded((folderId, cursor, max) => news(session, folderId, cursor, max)),
		threadMailIds: guarded((threadId, seed) => threadMailIds(session, threadId, seed)),
		download: guarded(async (blobId, _name, _type, max) => new Response(new Uint8Array(await fileOf(session, blobId, max)))),
		createDraft: guarded((draft) => createDraft(session, draft)),
		destroyMails: guarded((ids) => destroyMails(session, ids)),
		send: guarded((out) => send(session, login, out)),
		organize: guarded((mails, mark, move) => organize(session, mails, mark, move)),
		raw: guarded((id, max) => raw(session, id, max)),
		deliver: guarded((folderId, bytes, seen) => deliver(session, folderId, bytes, seen)),
		makeFolder: guarded((name) => makeFolder(session, name)),
		close: () => session.close(),
	};
}

/** Signs in to read once and leaves: what connecting a mailbox checks before it keeps the password. */
export async function checkReading(login: ImapLogin): Promise<void> {
	const server = imapServer(login);
	try {
		await server.shape();
	} finally {
		await server.close();
	}
}
