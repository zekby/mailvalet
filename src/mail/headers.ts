// A raw mail's header block, read byte for byte: each byte is one character (latin1), so what is written back is what came.
import type { Header } from "./model.ts";

/** Bytes as text, one character for each byte. */
export function latin1(bytes: Uint8Array): string {
	let out = "";
	const STEP = 8192;
	for (let at = 0; at < bytes.length; at += STEP) out += String.fromCharCode(...bytes.subarray(at, at + STEP));
	return out;
}

/** Text of one-byte characters as those bytes. */
export function bytesOfLatin1(text: string): Uint8Array {
	const out = new Uint8Array(text.length);
	for (let at = 0; at < text.length; at += 1) out[at] = text.charCodeAt(at) & 0xff;
	return out;
}

/** Where the header block ends (after the line break of its last line) and where the body starts (after the empty line). */
export function blockEnd(bytes: Uint8Array): { head: number; body: number } {
	for (let at = 0; at < bytes.length - 1; at += 1) {
		if (bytes[at] !== 0x0a) continue;
		if (bytes[at + 1] === 0x0a) return { head: at + 1, body: at + 2 };
		if (bytes[at + 1] === 0x0d && bytes[at + 2] === 0x0a) return { head: at + 1, body: at + 3 };
	}
	return { head: bytes.length, body: bytes.length };
}

/** A header block as headers in the mail's own order; a folded header is one line again. */
export function headersOf(block: string): Header[] {
	const headers: Header[] = [];
	for (const line of block.split(/\r?\n/)) {
		const last = headers.at(-1);
		if (/^[ \t]/.test(line) && last) last.value += ` ${line.trim()}`;
		else if (line.includes(":")) headers.push({ name: line.slice(0, line.indexOf(":")).trim(), value: line.slice(line.indexOf(":") + 1) });
	}
	return headers;
}

/** The header block without every header named `name`, folded lines and all; each other line keeps its own line break. */
export function withoutHeader(block: string, name: string): string {
	const target = name.toLowerCase();
	const out: string[] = [];
	let dropping = false;
	for (const line of block.split(/(?<=\n)/)) {
		if (!/^[ \t]/.test(line)) dropping = line.includes(":") && line.slice(0, line.indexOf(":")).trim().toLowerCase() === target;
		if (!dropping) out.push(line);
	}
	return out.join("");
}

/** Replaces quoted strings and parenthesized comments with spaces in one linear pass. */
function stripQuotedAndComments(value: string): string {
	let out = "";
	let quoted = false;
	let comments = 0;
	for (let at = 0; at < value.length; at += 1) {
		const ch = value[at];
		if (quoted) {
			if (ch === "\\" && at + 1 < value.length) at += 1;
			else if (ch === '"') quoted = false;
			continue;
		}
		if (comments > 0) {
			if (ch === "\\" && at + 1 < value.length) at += 1;
			else if (ch === "(") comments += 1;
			else if (ch === ")") comments -= 1;
			continue;
		}
		if (ch === '"') {
			quoted = true;
			out += " ";
		} else if (ch === "(") {
			comments = 1;
			out += " ";
		} else {
			out += ch;
		}
	}
	return out;
}

/** True when `token` is one `local@domain` address with no whitespace or delimiters. */
function isAddress(token: string): boolean {
	const at = token.indexOf("@");
	return at > 0 && at < token.length - 1 && token.indexOf("@", at + 1) === -1 && !/[\s<>,;:]/.test(token);
}

/** The address of one mailbox entry: the one inside its last angle brackets, or its bare tokens. One linear pass each. */
function addressesOfEntry(entry: string): string[] {
	const close = entry.indexOf(">");
	const open = close < 0 ? -1 : entry.lastIndexOf("<", close);
	if (open >= 0) {
		const inner = entry.slice(open + 1, close).trim();
		return isAddress(inner) ? [inner] : [];
	}
	return entry.split(/[\s<>:]+/).filter(isAddress);
}

/**
 * The addresses a header names, entry by entry: each comma or semicolon separates mailbox entries (a group's `name:` and `;` too),
 * and each entry gives its bracketed address or its bare ones, so `a@x, Name <b@y>` names both.
 */
export function addressesIn(value: string): string[] {
	return stripQuotedAndComments(value)
		.split(/[,;]/)
		.flatMap(addressesOfEntry)
		.map((one) => one.toLowerCase());
}
