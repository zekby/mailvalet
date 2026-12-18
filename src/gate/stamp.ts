// The gate's stamp: the header it writes on top of each mail it lets into an agent inbox, and the only thing that makes a mail in
// the inbox's folder one the inbox's agents may read.
//
//   X-Mailvalet-Gate: v=1; a=<inbox id>; t=<unix time>; d=<pass|none>; b=<SHA-256 of the body>; m=<HMAC-SHA-256>
//
// The MAC (a key of TOKEN_KEY's own for the gate, src/core/crypto.ts `macKey`) covers the inbox, the time, the DMARC verdict, the
// body's digest, and the canonical values of the headers an agent reads or answers by (SIGNED). A stamp copied onto another mail,
// into another inbox's folder, or onto changed headers does not hold; a changed body or file fails the digest when the mail is
// read whole (src/gate/view.ts). A stamp that came with the mail is taken out before the gate writes its own.
import { createHash } from "node:crypto";
import libmime from "libmime";
import { macHolds, macKey, macOf } from "../core/crypto.ts";
import { bytesOfLatin1 } from "../mail/headers.ts";
import type { Header } from "../mail/model.ts";

export const STAMP = "X-Mailvalet-Gate";
const VERSION = "1";

/**
 * The headers whose values the stamp binds: who wrote it, to whom, where answers go, what it is, which mail it answers, what the
 * tools read from headers alone (a sign-in code, a list mark), and how the body is read: text or a file, and the file's name.
 */
const SIGNED = [
	"from",
	"sender",
	"reply-to",
	"to",
	"cc",
	"subject",
	"date",
	"message-id",
	"in-reply-to",
	"references",
	"otp-token",
	"list-unsubscribe",
	"list-id",
	"content-type",
	"content-transfer-encoding",
	"content-disposition",
] as const;

export const gateKey = (tokenKey: string): Promise<CryptoKey> => macKey(tokenKey, "gate");

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** A value read byte for byte (one character for each byte, src/mail/headers.ts) as the UTF-8 it holds; any other value as it is. */
function asUnicode(value: string): string {
	if (!/[\x80-\xff]/.test(value) || /[^\x00-\xff]/.test(value)) return value;
	try {
		return UTF8.decode(bytesOfLatin1(value));
	} catch {
		return value;
	}
}

/**
 * A header value as every mail server gives it back, whichever form it keeps: unfolded, raw UTF-8 and RFC 2047 words decoded alike
 * (a server may encode a raw value it stores), NFC, control characters as space, runs of space as one, trimmed. Every other
 * character counts, so a changed letter of any script does not hold.
 */
export function canonical(value: string): string {
	const unfolded = asUnicode(value.replace(/\r?\n/g, ""));
	let decoded = unfolded;
	try {
		decoded = libmime.decodeWords(unfolded);
	} catch {
		// A word that does not decode is kept as it was written.
	}
	return decoded
		.normalize("NFC")
		.replace(/\p{Cc}/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
}

const CR = 0x0d;
const LF = 0x0a;

/**
 * The SHA-256 of the body as the digest reads it, base64url: carriage returns out and the trailing line breaks off, so a server
 * that changes line endings changes nothing. Hashed in place, a line at a time, so the body is never copied.
 */
export function bodyDigest(body: Uint8Array): string {
	let end = body.length;
	while (end > 0 && (body[end - 1] === CR || body[end - 1] === LF)) end -= 1;
	const hash = createHash("sha256");
	for (let from = 0; from < end; ) {
		const cr = body.indexOf(CR, from);
		const to = cr < 0 || cr >= end ? end : cr;
		hash.update(body.subarray(from, to));
		from = to + 1;
	}
	return hash.digest("base64url");
}

export type Stamped = { inbox: string; at: number; dmarc: boolean; body: string };

/**
 * The canonical values of the SIGNED headers, one line each. They are the sender's own, so they are the same each time the mail is
 * handed over, while the headers added on the way (Received, Authentication-Results) may change.
 */
export const signedLines = (headers: readonly Header[]): string[] =>
	SIGNED.map((name) => `${name}:${headers.filter((header) => header.name.trim().toLowerCase() === name).map((header) => canonical(header.value)).join("\u0000")}`);

function signed(stamp: Stamped, headers: readonly Header[]): string {
	return [`mailvalet-gate v${VERSION}`, stamp.inbox, String(stamp.at), stamp.dmarc ? "pass" : "none", stamp.body, ...signedLines(headers)].join("\n");
}

/** The stamp's header line, without its line break, for a mail with these headers. */
export async function stampLine(key: CryptoKey, stamp: Stamped, headers: readonly Header[]): Promise<string> {
	const mac = await macOf(key, signed(stamp, headers));
	return `${STAMP}: v=${VERSION}; a=${stamp.inbox}; t=${stamp.at}; d=${stamp.dmarc ? "pass" : "none"}; b=${stamp.body}; m=${mac}`;
}

const FIELD = /^\s*([a-z])=([A-Za-z0-9_-]+)\s*$/;

function fieldsOf(value: string): Map<string, string> | null {
	const fields = new Map<string, string>();
	for (const part of canonical(value).split(";")) {
		const found = FIELD.exec(part);
		if (!found || fields.has(found[1] as string)) return null;
		fields.set(found[1] as string, found[2] as string);
	}
	return fields;
}

/** The stamp of a mail, when it holds for this inbox and these headers; null for no stamp, two, or one that does not hold. */
export async function stampOf(key: CryptoKey, inbox: string, headers: readonly Header[] | undefined): Promise<Stamped | null> {
	const stamps = (headers ?? []).filter((header) => header.name.trim().toLowerCase() === STAMP.toLowerCase());
	if (stamps.length !== 1) return null;
	const fields = fieldsOf((stamps[0] as Header).value);
	const at = Number(fields?.get("t"));
	const verdict = fields?.get("d");
	const body = fields?.get("b");
	const mac = fields?.get("m");
	if (!fields || fields.get("v") !== VERSION || fields.get("a") !== inbox || !Number.isSafeInteger(at) || (verdict !== "pass" && verdict !== "none") || !body || !mac) return null;
	const stamp: Stamped = { inbox, at, dmarc: verdict === "pass", body };
	return (await macHolds(key, signed(stamp, headers ?? []), mac)) ? stamp : null;
}
