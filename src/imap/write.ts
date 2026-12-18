// Changing a mailbox over IMAP: drafts, marks and moves. A draft leaves over SMTP (src/imap/smtp.ts).
import MailComposer from "nodemailer/lib/mail-composer";
import type { MailHead, NewDraft } from "../mail/model.ts";
import { FORWARD_BYTES_MAX, type Mark, MailServerError, type Organized, type Sent } from "../mail/server.ts";
import { blockEnd, headersOf, latin1 } from "../mail/headers.ts";
import { gone } from "./fault.ts";
import { mailId, refOf, uidsOf } from "./ids.ts";
import type { ImapLogin } from "./login.ts";
import { people, withoutBcc } from "./mime.ts";
import { fileOf, refsOf } from "./read.ts";
import { live, type Session } from "./session.ts";
import { deliver as sendOverSmtp } from "./smtp.ts";

const MARKS: Record<Mark, { flag: string; set: boolean }> = { read: { flag: "\\Seen", set: true }, unread: { flag: "\\Seen", set: false }, flagged: { flag: "\\Flagged", set: true }, unflagged: { flag: "\\Flagged", set: false } };

const NOT_KEPT = (): MailServerError => new MailServerError("method", "The mail server did not keep the draft.");

export async function createDraft(session: Session, draft: NewDraft): Promise<string> {
	const attachments: { filename: string; contentType: string; content: Buffer }[] = [];
	// Counted as they are read, whatever sizes the mail claimed: they are all in memory at once until the draft is written.
	let bytes = 0;
	for (const file of draft.attachments) {
		const content = await fileOf(session, file.blobId, FORWARD_BYTES_MAX - bytes);
		bytes += content.byteLength;
		attachments.push({ filename: file.name ?? "file", contentType: file.type, content });
	}
	const messageId = `<${crypto.randomUUID()}@${draft.from.email.slice(draft.from.email.lastIndexOf("@") + 1)}>`;
	const to = (list: NewDraft["to"]) => list.map((one) => ({ name: one.name ?? "", address: one.email }));
	const mail = new MailComposer({
		from: { name: draft.from.name ?? "", address: draft.from.email },
		to: to(draft.to),
		cc: to(draft.cc),
		bcc: to(draft.bcc),
		subject: draft.subject,
		text: draft.text,
		html: draft.html,
		messageId,
		...(draft.inReplyTo ? { inReplyTo: draft.inReplyTo.map((id) => `<${id}>`).join(" ") } : {}),
		...(draft.references ? { references: draft.references.map((id) => `<${id}>`) } : {}),
		attachments,
		disableFileAccess: true,
		disableUrlAccess: true,
	}).compile();
	// The draft is where the Bcc line lives; it is taken out when the mail leaves.
	mail.keepBcc = true;
	const put = await (await session.client()).append(draft.draftsId, await mail.build(), ["\\Draft", "\\Seen"]);
	if (!put) throw NOT_KEPT();
	if (put.uid && put.uidValidity) return mailId(draft.draftsId, put.uidValidity, put.uid);
	// A server without UIDPLUS does not say which mail it made: it is the one with our Message-ID.
	return session.within(draft.draftsId, true, async (client, box) => {
		const uid = ((await client.search({ header: { "message-id": messageId } }, { uid: true })) || []).sort((a, b) => a - b).at(-1);
		if (!uid) throw NOT_KEPT();
		return mailId(draft.draftsId, box.uidValidity, uid);
	});
}

export async function destroyMails(session: Session, ids: readonly string[]): Promise<void> {
	for (const [path, refs] of await refsOf(session, ids)) {
		await session.within(path, false, async (client, box) => {
			const there = live(refs, box);
			if (there.length > 0) await client.messageDelete(uidsOf(there), { uid: true });
		});
	}
}

export async function send(session: Session, login: ImapLogin, out: { mailId: string; identityId: string; sentId: string | null }): Promise<Sent> {
	const ref = refOf(out.mailId, await session.keys());
	if (!ref) throw gone();
	return session.within(ref.path, false, async (client, box) => {
		const row = live([ref], box).length > 0 ? await client.fetchOne(String(ref.uid), { uid: true, envelope: true, source: true }, { uid: true }) : false;
		if (!row || !row.source) throw gone();
		const source = row.source;
		const envelope = row.envelope ?? {};
		const to = [...new Set([envelope.to, envelope.cc, envelope.bcc].flatMap((list) => people(list) ?? []).map((one) => one.email))];
		const refused = await sendOverSmtp(login, { from: out.identityId, to }, withoutBcc(source));
		// The mail left. What follows only tidies the mailbox: a failure there must not report the send as failed.
		// Gmail, and a provider the login says files its own copy, keep what they send.
		if (out.sentId && !login.keepsSent && !client.capabilities.has("X-GM-EXT-1")) await client.append(out.sentId, source, ["\\Seen"]).catch(() => undefined);
		await client.messageDelete(String(ref.uid), { uid: true }).catch(() => undefined);
		return { refused };
	});
}

export async function organize(session: Session, mails: readonly MailHead[], mark: Mark | null, move: { to: string } | null): Promise<Organized> {
	const failed: string[] = [];
	const renamed: Organized["renamed"] = {};
	for (const [path, refs] of await refsOf(session, mails.map((mail) => mail.id))) {
		const target = move && move.to !== path ? move.to : null;
		if (!mark && !target) continue;
		await session.within(path, false, async (client, box) => {
			const there = live(refs, box);
			failed.push(...refs.filter((ref) => !there.includes(ref)).map((ref) => ref.id));
			if (there.length === 0) return;
			const range = uidsOf(there);
			const marked = !mark || (MARKS[mark].set ? await client.messageFlagsAdd(range, [MARKS[mark].flag], { uid: true }) : await client.messageFlagsRemove(range, [MARKS[mark].flag], { uid: true }));
			const moved = marked && target ? await client.messageMove(range, target, { uid: true }) : null;
			if (!marked || moved === false) {
				failed.push(...there.map((ref) => ref.id));
				return;
			}
			if (!moved) return;
			for (const ref of there) {
				const uid = moved.uidMap?.get(ref.uid);
				renamed[ref.id] = uid && moved.uidValidity ? mailId(target as string, moved.uidValidity, uid) : null;
			}
		});
	}
	return { failed, renamed };
}

const tooLarge = (): MailServerError => new MailServerError("method", "The mail is larger than Mailvalet reads.", "tooLarge");

/** A whole mail as the server keeps it; null when it has none by that id. Never more than `max` bytes are held. */
export async function raw(session: Session, id: string, max: number): Promise<Uint8Array | null> {
	const ref = refOf(id, await session.keys());
	if (!ref) return null;
	return session.within(ref.path, true, async (client, box) => {
		if (live([ref], box).length === 0) return null;
		const sized = await client.fetchOne(String(ref.uid), { uid: true, size: true }, { uid: true });
		if (!sized) return null;
		if ((sized.size ?? 0) > max) throw tooLarge();
		// A partial fetch (RFC 9051 6.4.5, BODY[]<0.n>): a server whose size was wrong still sends at most one byte past `max`.
		const row = await client.fetchOne(String(ref.uid), { uid: true, source: { maxLength: max + 1 } }, { uid: true });
		if (row && row.source && row.source.byteLength > max) throw tooLarge();
		// A view of the Buffer, not a copy: a whole mail is held once.
		return row && row.source ? new Uint8Array(row.source.buffer, row.source.byteOffset, row.source.byteLength) : null;
	});
}

const NOT_KEPT_MAIL = (): MailServerError => new MailServerError("method", "The mail server did not keep the mail.");

/**
 * Writes a whole mail into a folder. A server without UIDPLUS does not say which mail it made: it is the one, among the mails the
 * folder got since, whose first header is this mail's (the gate's stamp, src/gate/stamp.ts, which no other mail has).
 */
export async function deliver(session: Session, folderId: string, bytes: Uint8Array, seen: boolean): Promise<string> {
	const client = await session.client();
	const next = client.capabilities.has("UIDPLUS") ? null : await session.within(folderId, true, async (_client, box) => box.uidNext);
	const put = await client.append(folderId, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), seen ? ["\\Seen"] : []);
	if (!put) throw NOT_KEPT_MAIL();
	if (put.uid && put.uidValidity) return mailId(folderId, put.uidValidity, put.uid);
	const first = headersOf(latin1(bytes.subarray(0, blockEnd(bytes).head)))[0];
	return session.within(folderId, true, async (found, box) => {
		const uids = first ? (await found.search({ uid: `${next ?? 1}:*`, header: { [first.name]: first.value.trim() } }, { uid: true })) || [] : [];
		// It was kept, so this is not a refusal: what is open is which mail it is.
		if (uids.length !== 1) throw new MailServerError("unreachable", "The mail server kept the mail but did not say which one it is.");
		return mailId(folderId, box.uidValidity, uids[0] as number);
	});
}

/** Makes a folder at the top of the mailbox; its id is its path. */
export async function makeFolder(session: Session, name: string): Promise<string> {
	return (await (await session.client()).mailboxCreate(name)).path;
}
