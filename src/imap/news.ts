// New mail in a folder over IMAP. A folder gives each new mail a larger UID than any before it (RFC 3501 2.3.1.1), so the cursor is
// the folder's UIDVALIDITY and the next UID it will give: what has that UID or a larger one came since.
import type { News } from "../mail/model.ts";
import { mailId } from "./ids.ts";
import type { Session } from "./session.ts";

const cursorOf = (validity: bigint | string, next: number): string => `${validity}.${next}`;

export function news(session: Session, path: string, cursor: string | null, max: number): Promise<News> {
	return session.within(path, true, async (client, box) => {
		const now = cursorOf(box.uidValidity, box.uidNext);
		if (cursor === null) return { ids: [], cursor: now, more: false, lost: false };
		const [validity, next] = cursor.split(".");
		const from = Number(next);
		// The folder was made again: its old UIDs name nothing.
		if (validity !== String(box.uidValidity) || !Number.isInteger(from) || from < 1) return { ids: [], cursor: now, more: false, lost: true };
		// `n:*` always names the newest mail, also when its UID is below n.
		const found = ((await client.search({ uid: `${from}:*` }, { uid: true })) || []).filter((uid) => uid >= from).sort((a, b) => a - b);
		const uids = found.slice(0, max);
		const more = found.length > uids.length;
		// A mail that came after the folder was opened has a UID past the one the folder named then; the cursor never goes back.
		const after = Math.max(box.uidNext, from, (uids.at(-1) ?? 0) + 1);
		return { ids: uids.map((uid) => mailId(path, box.uidValidity, uid)), cursor: cursorOf(box.uidValidity, more ? (uids.at(-1) ?? from) + 1 : after), more, lost: false };
	});
}
