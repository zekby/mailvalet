// Reading mail over IMAP: heads, whole mails, files, counts and conversations.
import type { FetchMessageObject, FetchQueryObject, ImapFlow } from "imapflow";
import { BODY_BYTES, type Counts, type MailFull, type MailHead } from "../mail/model.ts";
import { MailServerError, TOO_LARGE } from "../mail/server.ts";
import { gone } from "./fault.ts";
import { blobId, blobOf, byFolder, mailId, type Ref, refOf, threadId, threadOf, uidsOf } from "./ids.ts";
import { decoded, hasFiles, headersOf, htmlPartOf, type Leaf, messageIds, partsOf, people, previewOf } from "./mime.ts";
import { live, type Session } from "./session.ts";

const FILE_BYTES = 25_000_000;
const PREVIEW_BYTES = 1_024;
/** HTML carries its styles before its words. */
const HTML_PREVIEW_BYTES = 12_000;

const KEYWORDS: Record<string, string> = { "\\Seen": "$seen", "\\Flagged": "$flagged", "\\Draft": "$draft", "\\Answered": "$answered" };

export const timeOf = (date: Date | string | undefined): number => (date === undefined ? 0 : new Date(date).getTime());
const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

async function bytesOf(stream: AsyncIterable<Uint8Array>, limit: number): Promise<Buffer> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of stream) {
		size += chunk.byteLength;
		if (size > limit) throw new MailServerError("method", "The message part exceeds the size limit.", TOO_LARGE);
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

/** The mails that ids name, by folder. An id that names none is left out. */
export async function refsOf(session: Session, ids: readonly string[]): Promise<Map<string, Ref[]>> {
	const keys = await session.keys();
	return byFolder(ids.flatMap((id) => refOf(id, keys) ?? []));
}

/** IMAP flags as JMAP keywords. The server's other marks (`\\Recent`, `\\Deleted`) are not a mail's keywords. */
function keywordsOf(flags: Set<string> | undefined): Record<string, boolean> {
	return Object.fromEntries([...(flags ?? [])].flatMap((flag) => (KEYWORDS[flag] ? [[KEYWORDS[flag], true]] : flag.startsWith("\\") ? [] : [[flag.toLowerCase(), true]])));
}

function headOf(path: string, validity: bigint, row: FetchMessageObject, preview: string, withHeaders: boolean): MailHead {
	const envelope = row.envelope ?? {};
	const headers = row.headers ? headersOf(row.headers) : [];
	const headerValue = (name: string): string | undefined => headers.find((header) => header.name.toLowerCase() === name)?.value;
	const otp = headerValue("otp-token")?.trim();
	const id = mailId(path, validity, row.uid);
	return {
		id,
		// A server that names no conversations: each mail is its own.
		threadId: row.threadId ? threadId(path, validity, row.threadId) : id,
		mailboxIds: { [path]: true },
		keywords: keywordsOf(row.flags),
		from: people(envelope.from),
		to: people(envelope.to),
		cc: people(envelope.cc),
		replyTo: people(envelope.replyTo),
		subject: envelope.subject ?? null,
		receivedAt: iso(timeOf(row.internalDate)),
		preview,
		hasAttachment: hasFiles(partsOf(row.bodyStructure).files),
		messageId: messageIds(envelope.messageId),
		inReplyTo: messageIds(headerValue("in-reply-to")),
		references: messageIds(headerValue("references")),
		otpToken: otp || null,
		isBulk: Boolean(headerValue("list-unsubscribe") || headerValue("list-id")),
		...(withHeaders ? { headers } : {}),
	};
}

async function rowsOf(client: ImapFlow, refs: readonly Ref[], withHeaders: boolean): Promise<FetchMessageObject[]> {
	if (refs.length === 0) return [];
	const threads = client.capabilities.has("OBJECTID") || client.capabilities.has("X-GM-EXT-1");
	const query: FetchQueryObject = { uid: true, flags: true, envelope: true, internalDate: true, bodyStructure: true, threadId: threads, headers: withHeaders ? true : ["references", "in-reply-to", "otp-token", "list-unsubscribe", "list-id"] };
	return client.fetchAll(uidsOf(refs), query, { uid: true });
}

/** The first words of each mail's text, read in one request for each kind of mail. */
async function previewsOf(client: ImapFlow, rows: readonly FetchMessageObject[]): Promise<Map<number, string>> {
	const texts = new Map<number, Leaf>();
	const groups = new Map<string, number[]>();
	for (const row of rows) {
		const { text } = partsOf(row.bodyStructure);
		if (!text) continue;
		texts.set(row.uid, text);
		const key = `${text.part} ${text.type === "text/html" ? HTML_PREVIEW_BYTES : PREVIEW_BYTES}`;
		groups.set(key, [...(groups.get(key) ?? []), row.uid]);
	}
	const previews = new Map<number, string>();
	for (const [key, uids] of groups) {
		const [part, bytes] = key.split(" ") as [string, string];
		for (const got of await client.fetchAll(uids.join(","), { uid: true, bodyParts: [{ key: part, start: 0, maxLength: Number(bytes) }] }, { uid: true })) {
			const text = texts.get(got.uid);
			const first = got.bodyParts?.values().next().value;
			if (text && first) previews.set(got.uid, previewOf(decoded(first, text.encoding, text.charset), text.type));
		}
	}
	return previews;
}

/** Heads in the order of `ids`. */
export async function heads(session: Session, ids: readonly string[], withHeaders: boolean): Promise<MailHead[]> {
	const found: MailHead[] = [];
	for (const [path, refs] of await refsOf(session, ids)) {
		await session.within(path, true, async (client, box) => {
			const rows = await rowsOf(client, live(refs, box), withHeaders);
			const previews = await previewsOf(client, rows);
			for (const row of rows) found.push(headOf(path, box.uidValidity, row, previews.get(row.uid) ?? "", withHeaders));
		});
	}
	const order = new Map(ids.map((id, index) => [id, index]));
	return found.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

const partOf = (mail: string, leaf: Leaf): MailFull["attachments"][number] => ({ partId: leaf.part, blobId: blobId(mail, leaf.part), type: leaf.type, name: leaf.name, size: leaf.bytes, charset: leaf.charset });

export async function fulls(session: Session, ids: readonly string[], withHeaders: boolean, withHtml = false): Promise<MailFull[]> {
	const found: MailFull[] = [];
	for (const [path, refs] of await refsOf(session, ids)) {
		await session.within(path, true, async (client, box) => {
			for (const row of await rowsOf(client, live(refs, box), withHeaders)) {
				const { text, files } = partsOf(row.bodyStructure);
				const html = htmlPartOf(row.bodyStructure);
				const got = text ? await client.download(String(row.uid), text.part, { uid: true, maxBytes: BODY_BYTES }) : null;
				const value = got?.content ? (await bytesOf(got.content, BODY_BYTES)).toString("utf8") : "";
				const bodyValues: MailFull["bodyValues"] = text ? { [text.part]: { value, isTruncated: text.bytes > BODY_BYTES } } : {};
				const id = mailId(path, box.uidValidity, row.uid);
				let htmlBody: MailFull["htmlBody"] = text?.type === "text/html" ? [partOf(id, text)] : [];
				let htmlValue = "";
				if (text?.type !== "text/html" && html && (withHtml || value.trim() === "")) {
					const gotHtml = await client.download(String(row.uid), html.part, { uid: true, maxBytes: BODY_BYTES });
					htmlValue = gotHtml?.content ? (await bytesOf(gotHtml.content, BODY_BYTES)).toString("utf8") : "";
					bodyValues[html.part] = { value: htmlValue, isTruncated: html.bytes > BODY_BYTES };
					htmlBody = [partOf(id, html)];
				}
				const preview = text && value.trim() !== "" ? previewOf(value, text.type) : html && htmlValue ? previewOf(htmlValue, html.type) : "";
				const head = headOf(path, box.uidValidity, row, preview, withHeaders);
				found.push({
					...head,
					bcc: people(row.envelope?.bcc),
					textBody: text ? [partOf(head.id, text)] : [],
					htmlBody,
					attachments: files.map((leaf) => ({ ...partOf(head.id, leaf), partId: null })),
					bodyValues,
				});
			}
		});
	}
	return found;
}

/** The bytes of one file of a mail, as the sender attached it. */
export async function fileOf(session: Session, blob: string, limit = FILE_BYTES): Promise<Buffer> {
	const named = blobOf(blob, await session.keys());
	if (!named) throw gone();
	return session.within(named.ref.path, true, async (client, box) => {
		if (live([named.ref], box).length === 0) throw gone();
		const got = await client.download(String(named.ref.uid), named.part, { uid: true, maxBytes: limit + 1, decodeText: false });
		if (!got.content) throw gone();
		return bytesOf(got.content, limit);
	});
}

export async function counts(session: Session): Promise<Counts> {
	const listed = await (await session.client()).list({ statusQuery: { messages: true, unseen: true } });
	return Object.fromEntries(listed.map((one) => [one.path, { total: one.status?.messages ?? 0, unread: one.status?.unseen ?? 0 }]));
}

export async function threadMailIds(session: Session, id: string, seed?: Pick<MailHead, "id" | "messageId" | "inReplyTo" | "references">): Promise<string[]> {
	const keys = await session.keys();
	const thread = threadOf(id, keys);
	if (thread) {
		return session.within(thread.path, true, async (client, box) => {
			if (thread.validity !== String(box.uidValidity)) return [];
			const uids = (await client.search({ threadId: thread.thread, deleted: false }, { uid: true })) || [];
			return uids.sort((a, b) => a - b).map((uid) => mailId(thread.path, box.uidValidity, uid));
		});
	}
	const ref = refOf(id, keys);
	if (!ref) return [];
	const root = seed?.references?.[0] ?? seed?.inReplyTo?.[0] ?? seed?.messageId?.[0];
	if (!root || root.length > 250 || /[\s<>]/.test(root)) return [id];
	const target = `<${root}>`;
	return session.within(ref.path, true, async (client, box) => {
		if (ref.validity !== String(box.uidValidity)) return [];
		const uids = new Set<number>([ref.uid]);
		for (const header of ["message-id", "references", "in-reply-to"] as const) {
			const matched = (await client.search({ header: { [header]: target }, deleted: false }, { uid: true })) || [];
			for (const uid of matched) uids.add(uid);
		}
		return [...uids].sort((a, b) => a - b).map((uid) => mailId(ref.path, box.uidValidity, uid));
	});
}
