// New mail of a folder, no more than a piece of work can check for a sender rule (src/mail/sender-check.ts). A batch moves the
// cursor past every mail it lists (src/jmap/news.ts, src/imap/news.ts): a mail listed past the room would be unverified, hidden
// and never told again, while one not listed stays new for the next poll or run.
import type { News } from "../mail/model.ts";
import type { MailServer } from "../mail/server.ts";

/**
 * At most `max` mails, and no more than `room`. A whole page is asked first: over JMAP `max` counts every change of the account,
 * so a batch of only `room` changes would move slowly through a busy mailbox. Past the room the same cursor is asked again for
 * `room`, and the server ends that batch, and its cursor, there. With no room the cursor stays, and more is said to come; a first
 * look, with no cursor, lists no mail and goes ahead.
 */
export async function newsWithin(server: Pick<MailServer, "news">, folderId: string, cursor: string | null, max: number, room: number): Promise<News> {
	if (cursor !== null && room < 1) return { ids: [], cursor, more: true, lost: false };
	const came = await server.news(folderId, cursor, max);
	return came.ids.length > room ? server.news(folderId, cursor, room) : came;
}
