// The parts of a mail as IMAP gives them: its header block, its body structure, and the first bytes of its text.
import { Headers as MailHeaders } from "@zone-eu/mailsplit";
import iconv from "iconv-lite";
import type { MessageAddressObject, MessageStructureObject } from "imapflow";
import { decode as fromBase64 } from "libbase64";
import { decode as fromQuotedPrintable } from "libqp";
import type { Address, Header } from "../mail/model.ts";
import { textOfPart } from "../text/clean.ts";

/** A header block as headers in the mail's own order (RFC 5322 2.2); a folded header is one line again. */
export function headersOf(block: Uint8Array): Header[] {
	return new MailHeaders(Buffer.from(block)).getList().flatMap(({ line }) => {
		const colon = line.indexOf(":");
		return colon < 1 ? [] : [{ name: line.slice(0, colon).trim(), value: line.slice(colon + 1).replace(/\r?\n[ \t]+/g, " ") }];
	});
}

/** The Message-IDs in a header's text, without angle brackets; null when it has none. */
export function messageIds(text: string | undefined): string[] | null {
	const ids = [...(text ?? "").matchAll(/<([^<>\s]+)>/g)].map((match) => match[1] as string);
	return ids.length > 0 ? ids : null;
}

export function people(list: MessageAddressObject[] | undefined): Address[] | null {
	const found = (list ?? []).flatMap((one) => (one.address ? [{ name: one.name?.trim() || null, email: one.address }] : []));
	return found.length > 0 ? found : null;
}

/** One part of a mail that holds content: its number for FETCH, and what the structure says of it. */
/** `attached`: the sender marked it as a file to open, not as text to show. */
export type Leaf = { part: string; type: string; encoding: string; charset: string | null; name: string | null; inline: boolean; attached: boolean; bytes: number };

const BASE64_GROWTH = 4 / 3;

function leaves(node: MessageStructureObject, out: Leaf[]): Leaf[] {
	// A mail inside a mail is one file, not parts of this mail.
	if (node.childNodes && node.type.toLowerCase().startsWith("multipart/")) {
		for (const child of node.childNodes) leaves(child, out);
		return out;
	}
	const encoding = (node.encoding ?? "7bit").toLowerCase();
	const size = node.size ?? 0;
	out.push({
		// A mail of one part has no part number in its structure; FETCH calls that part 1.
		part: node.part ?? "1",
		type: node.type.toLowerCase(),
		encoding,
		charset: node.parameters?.charset ?? null,
		name: node.dispositionParameters?.filename ?? node.parameters?.name ?? null,
		inline: node.disposition?.toLowerCase() === "inline",
		attached: node.disposition?.toLowerCase() === "attachment",
		bytes: encoding === "base64" ? Math.floor(size / BASE64_GROWTH) : size,
	});
	return out;
}

const isText = (leaf: Leaf): boolean => !leaf.attached && leaf.name === null && (leaf.type === "text/plain" || leaf.type === "text/html");

/** The part a reader shows as the mail's text (plain before HTML), and the parts that are files. */
export function partsOf(structure: MessageStructureObject | undefined): { text: Leaf | null; files: Leaf[] } {
	const all = structure ? leaves(structure, []) : [];
	const text = all.find((leaf) => isText(leaf) && leaf.type === "text/plain") ?? all.find(isText) ?? null;
	return { text, files: all.filter((leaf) => !isText(leaf)) };
}

/** The first non-attached, unnamed `text/html` part of a mail, if any. */
export function htmlPartOf(structure: MessageStructureObject | undefined): Leaf | null {
	const all = structure ? leaves(structure, []) : [];
	return all.find((leaf) => !leaf.attached && leaf.name === null && leaf.type === "text/html") ?? null;
}

/** A mail has attached files when a part is a file a person would open, not a picture shown inside the text. */
export const hasFiles = (files: readonly Leaf[]): boolean => files.some((leaf) => !leaf.inline);

const TRANSFER: Record<string, (raw: Buffer) => Buffer> = {
	base64: (raw) => fromBase64(raw.toString("latin1")),
	"quoted-printable": fromQuotedPrintable,
};

/** The first bytes of a part as text: its transfer encoding removed, its charset read. The cut may fall inside a character. */
export function decoded(bytes: Uint8Array, encoding: string, charset: string | null): string {
	const raw = Buffer.from(bytes);
	const plain = TRANSFER[encoding]?.(raw) ?? raw;
	return iconv.decode(plain, charset && iconv.encodingExists(charset) ? charset : "utf-8").replace(/\uFFFD+$/, "");
}

export const PREVIEW_CHARS = 256;

/** The first words of a mail's text, as one line. */
export const previewOf = (text: string, type: string): string => textOfPart(text, type).replace(/\s+/g, " ").trim().slice(0, PREVIEW_CHARS);

const HEAD_END = /\r?\n\r?\n/;

/** The mail as it leaves: without its Bcc header. The copy in Sent keeps it. */
export function withoutBcc(raw: Uint8Array): Buffer {
	const whole = Buffer.from(raw);
	const blank = HEAD_END.exec(whole.toString("latin1"));
	const end = blank ? blank.index + blank[0].length : whole.length;
	const head = new MailHeaders(whole.subarray(0, end));
	head.remove("bcc");
	return Buffer.concat([head.build(), whole.subarray(end)]);
}
