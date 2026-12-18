// New mail in a folder over JMAP: Email/changes names the mails made since a state of the account (RFC 8620 5.2).
// A mail moved into the folder later is not new here. Email/queryChanges cannot tell it apart: for a filter on a folder it
// names every changed mail of the folder as added (RFC 8620 5.6), so a mail marked read would be told as new mail.
import type { News } from "../mail/model.ts";
import { MailServerError } from "../mail/server.ts";
import { call, type Conn, resultOf } from "./client.ts";

/** The server's name for a state too old to count from (RFC 8620 5.2). */
const TOO_OLD = "cannotCalculateChanges";

async function stateNow(conn: Conn): Promise<string> {
	const answers = await call(conn, [["Email/get", { ids: [] }, "s"]]);
	return String(answers.s?.state ?? "");
}

export async function news(conn: Conn, folderId: string, cursor: string | null, max: number): Promise<News> {
	if (cursor === null) return { ids: [], cursor: await stateNow(conn), more: false, lost: false };
	try {
		const answers = await call(conn, [
			["Email/changes", { sinceState: cursor, maxChanges: max }, "c"],
			["Email/get", { "#ids": resultOf("c", "Email/changes", "/created"), properties: ["mailboxIds", "receivedAt"] }, "g"],
		]);
		const made = ((answers.g?.list ?? []) as { id: string; mailboxIds: Record<string, boolean>; receivedAt: string }[])
			.filter((mail) => mail.mailboxIds[folderId] === true)
			.sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
		return { ids: made.map((mail) => mail.id), cursor: String(answers.c?.newState ?? cursor), more: answers.c?.hasMoreChanges === true, lost: false };
	} catch (error) {
		if (!(error instanceof MailServerError) || error.type !== TOO_OLD) throw error;
		return { ids: [], cursor: await stateNow(conn), more: false, lost: true };
	}
}
