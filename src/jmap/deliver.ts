// Whole mails over JMAP: read one as the server keeps it, write one into a folder (RFC 8620 6.1 upload, RFC 8621 4.8 Email/import),
// and make a folder. Used by agent inboxes (src/gate/).
import { streamWithin, jsonWithin } from "../core/bounded.ts";
import { MailServerError } from "../mail/server.ts";
import { call, type Conn, download, openSession } from "./client.ts";

type Created = { created?: Record<string, { id: string }>; notCreated?: Record<string, { type?: string; description?: string }> };

const refused = (what: string, error: { type?: string; description?: string } | undefined): MailServerError =>
	new MailServerError("method", `The mail server refused ${what}.`, error?.type ?? null, `It said: ${error?.description ?? error?.type ?? "no reason given"}.`);

const tooLarge = (): MailServerError => new MailServerError("method", "The mail is larger than Mailvalet reads.", "tooLarge");

/** A whole mail as the server keeps it; null when it has none by that id. Read as a stream and stopped past `max` bytes. */
export async function raw(conn: Conn, id: string, max: number): Promise<Uint8Array | null> {
	const got = (await call(conn, [["Email/get", { ids: [id], properties: ["blobId", "size"] }, "g"]])).g?.list as { blobId?: unknown; size?: unknown }[] | undefined;
	const mail = got?.[0];
	if (!mail || typeof mail.blobId !== "string") return null;
	const size = typeof mail.size === "number" ? mail.size : 0;
	if (size > max) throw tooLarge();
	const bytes = await streamWithin((await download(conn, mail.blobId, "mail.eml", "message/rfc822")).body, max, size);
	if (!bytes) throw tooLarge();
	return bytes;
}

/** The upload address, read from the session now: it is the mail server's own origin or none. */
async function uploadUrl(conn: Conn): Promise<string> {
	if (!conn.sessionUrl) throw new MailServerError("unreachable", "This mail server's session is not known.");
	const session = await openSession(new URL(conn.sessionUrl), conn.auth);
	if (!session.uploadUrl) throw new MailServerError("unreachable", "This mail server takes files on another address, which Mailvalet does not write to.");
	return session.uploadUrl.replace("{accountId}", encodeURIComponent(conn.accountId));
}

const ANSWER_MS = 60_000;
const UPLOAD_ANSWER_BYTES = 100_000;

export async function deliver(conn: Conn, folderId: string, bytes: Uint8Array, seen: boolean): Promise<string> {
	const response = await fetch(await uploadUrl(conn), {
		method: "POST",
		headers: { authorization: conn.auth, "content-type": "message/rfc822", accept: "application/json" },
		body: bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes),
		redirect: "manual",
		signal: AbortSignal.timeout(ANSWER_MS),
	}).catch(() => null);
	if (!response) throw new MailServerError("unreachable", "The mail server did not answer.");
	if (response.status === 401 || response.status === 403) throw new MailServerError("refused", "The mail server did not take the password.");
	if (!response.ok) throw new MailServerError("unreachable", `The mail server answered HTTP ${response.status}.`);
	const blobId = ((await jsonWithin(response, UPLOAD_ANSWER_BYTES)) as { blobId?: unknown } | null)?.blobId;
	if (typeof blobId !== "string") throw new MailServerError("unreachable", "The mail server's answer is not JMAP.");
	const email = { blobId, mailboxIds: { [folderId]: true }, keywords: seen ? { $seen: true } : {} };
	const answer = (await call(conn, [["Email/import", { emails: { mail: email } }, "i"]])).i as Created;
	const id = answer.created?.mail?.id;
	if (!id) throw refused("the mail", answer.notCreated?.mail);
	return id;
}

export async function makeFolder(conn: Conn, name: string): Promise<string> {
	const answer = (await call(conn, [["Mailbox/set", { create: { folder: { name, parentId: null } } }, "m"]])).m as Created;
	const id = answer.created?.folder?.id;
	if (!id) throw refused("the folder", answer.notCreated?.folder);
	return id;
}
