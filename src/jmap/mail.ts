// Reading a mailbox over JMAP Mail (RFC 8621): folders, sending addresses, searches, whole mails.
import { BODY_BYTES, type Counts, type Found, type Identity, type MailFull, type MailHead, type Query, senderName, type Shape } from "../mail/model.ts";
import { MailServerError } from "../mail/server.ts";
import { textOfPart } from "../text/clean.ts";
import { type Answers, CAPABILITY, call, type Conn, type Invocation, resultOf } from "./client.ts";

const PREVIEW_CHARS = 256;
const NO_SUBMISSION = new Set(["unknownCapability", "unknownMethod", "accountNotSupportedByMethod"]);

const HEAD = [
	"id",
	"threadId",
	"mailboxIds",
	"keywords",
	"from",
	"to",
	"cc",
	"replyTo",
	"subject",
	"receivedAt",
	"preview",
	"hasAttachment",
	"messageId",
	"inReplyTo",
	"references",
	"header:OTP-Token",
	"header:List-Unsubscribe",
	"header:List-Id",
];
const FULL = [...HEAD, "bcc", "textBody", "attachments", "bodyValues"];

const headProps = (withHeaders: boolean): string[] => (withHeaders ? [...HEAD, "headers"] : HEAD);
const listOf = <T>(answers: Answers, id: string): T[] => (answers[id]?.list ?? []) as T[];

function normalize<T extends MailHead>(raw: Record<string, unknown>): T {
	const token = raw["header:OTP-Token"];
	const isBulk = Boolean(raw["header:List-Unsubscribe"] || raw["header:List-Id"]);
	const clean = Object.fromEntries(Object.entries(raw).filter(([key]) => !key.startsWith("header:")));
	return { ...clean, otpToken: typeof token === "string" ? token : null, isBulk } as T;
}

/** Folders with their counts, and sending addresses, in one request. */
export async function shape(conn: Conn): Promise<Shape & { counts: Counts }> {
	let answers: Answers;
	let withIdentities = true;
	try {
		answers = await call(
			conn,
			[
				["Mailbox/get", { properties: ["name", "role", "parentId", "totalEmails", "unreadEmails"] }, "f"],
				["Identity/get", { properties: ["email", "name"] }, "i"],
			],
			[CAPABILITY.core, CAPABILITY.mail, CAPABILITY.submission],
		);
	} catch (error) {
		if (!(error instanceof MailServerError) || error.fault !== "method" || !NO_SUBMISSION.has(error.type ?? "")) throw error;
		withIdentities = false;
		answers = await call(conn, [["Mailbox/get", { properties: ["name", "role", "parentId", "totalEmails", "unreadEmails"] }, "f"]], [CAPABILITY.core, CAPABILITY.mail]);
	}
	type Raw = { id: string; name: string; role: string | null; parentId: string | null; totalEmails: number; unreadEmails: number };
	const boxes = listOf<Raw>(answers, "f");
	return {
		folders: boxes.map((box) => ({ id: box.id, name: box.name, role: box.role, parentId: box.parentId })),
		counts: Object.fromEntries(boxes.map((box) => [box.id, { total: box.totalEmails, unread: box.unreadEmails }])),
		identities: withIdentities ? listOf<Identity>(answers, "i").map((one) => ({ id: one.id, email: one.email.toLowerCase(), name: senderName(one.name) ?? "" })) : [],
	};
}

export async function search(conn: Conn, query: Query): Promise<Found> {
	const find: Invocation = [
		"Email/query",
		{ ...(query.filter ? { filter: query.filter } : {}), sort: [{ property: "receivedAt", isAscending: false }], position: query.position, limit: query.limit, calculateTotal: true },
		"q",
	];
	const get: Invocation = ["Email/get", { "#ids": resultOf("q", "Email/query", "/ids"), properties: headProps(query.withHeaders) }, "g"];
	const answers = await call(conn, [find, get]);
	const order = (answers.q?.ids ?? []) as string[];
	const byId = new Map(listOf<Record<string, unknown>>(answers, "g").map((raw) => [String(raw.id), normalize<MailHead>(raw)]));
	const mails = order.map((id) => byId.get(id)).filter((mail): mail is MailHead => mail !== undefined);
	return { mails, total: Number(answers.q?.total ?? mails.length), partial: false };
}

/** Heads of the mails that exist among `ids`. */
export async function heads(conn: Conn, ids: readonly string[], withHeaders: boolean): Promise<MailHead[]> {
	if (ids.length === 0) return [];
	return listOf<Record<string, unknown>>(await call(conn, [["Email/get", { ids, properties: headProps(withHeaders) }, "g"]]), "g").map((raw) => normalize<MailHead>(raw));
}

const hasPlainText = (mail: MailFull): boolean =>
	mail.textBody.some((part) => {
		const value = part.partId ? mail.bodyValues[part.partId]?.value : undefined;
		return value !== undefined && textOfPart(value, part.type).length > 0;
	});

function htmlPreviewOf(mail: MailFull): string {
	return (mail.htmlBody ?? [])
		.map((part) => (part.partId ? mail.bodyValues[part.partId]?.value : undefined))
		.filter((value): value is string => typeof value === "string" && value.length > 0)
		.map((value) => textOfPart(value, "text/html"))
		.filter(Boolean)
		.join(" ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, PREVIEW_CHARS);
}

/** Whole mails: head, text body and the list of attached files. */
export async function fulls(conn: Conn, ids: readonly string[], withHeaders: boolean, withHtml = false): Promise<MailFull[]> {
	if (ids.length === 0) return [];
	const fetchBatch = async (batch: readonly string[], html: boolean): Promise<MailFull[]> => {
		const properties = [...FULL, ...(html ? ["htmlBody"] : []), ...(withHeaders ? ["headers"] : [])];
		const args = { ids: batch, properties, fetchTextBodyValues: true, ...(html ? { fetchHTMLBodyValues: true } : {}), maxBodyValueBytes: BODY_BYTES, bodyProperties: ["partId", "blobId", "type", "name", "size", "charset"] };
		return listOf<Record<string, unknown>>(await call(conn, [["Email/get", args, "g"]]), "g").map((raw) => normalize<MailFull>(raw));
	};
	const mails = await fetchBatch(ids, withHtml);
	if (withHtml) return mails;
	const emptyIds = mails.filter((one) => !hasPlainText(one)).map((one) => one.id);
	if (emptyIds.length === 0) return mails;
	const byId = new Map(
		(await fetchBatch(emptyIds, true)).map((one) => {
			const fallback = htmlPreviewOf(one);
			const existing = one.preview.trim();
			const preview = fallback ? (existing && existing !== fallback ? `${existing}\n${fallback}` : fallback) : one.preview;
			return [one.id, { ...one, preview }] as const;
		}),
	);
	return mails.map((one) => byId.get(one.id) ?? one);
}

/** The ids of every mail in a conversation, oldest first. */
export async function threadMailIds(conn: Conn, threadId: string): Promise<string[]> {
	const answers = await call(conn, [["Thread/get", { ids: [threadId] }, "t"]]);
	return listOf<{ emailIds: string[] }>(answers, "t")[0]?.emailIds ?? [];
}
