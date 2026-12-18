// Whether the mail server itself checked a mail's sender. A From line is only what the sender typed; a sender rule counts it
// when the receiving server passed DMARC for it (RFC 8601 Authentication-Results). DMARC proves the domain a mail came from,
// never the person who wrote it.
//
// Anyone can write an Authentication-Results header into a mail they send. So a result counts only when it names the mailbox's
// own server as the one that checked (`trustOf`): a server takes out a header that claims its own name before it adds its own
// (RFC 8601 5), and a result under any other name, or under none, proves nothing.
import type { Header } from "./model.ts";

/**
 * A receiving server writes its own Received and Authentication-Results above everything the sender sent, so its result is the
 * first Authentication-Results header, with at most one hop from outside above it. A hop inside the server, a Received that
 * names no `from` as Gmail writes on top, is not counted. A result further down came with the mail and proves nothing.
 */
const OUTSIDE_HOPS_ABOVE = 1;
const FROM_OUTSIDE = /^\s*from\s/i;

const DMARC_RESULT = /^\s*dmarc\s*=\s*([a-z]+)(.*)$/is;
/** The domain DMARC was checked for. Some servers write the whole address, in angle brackets. */
const CHECKED_FROM = /(?:^|\s)header\.from\s*=\s*<?(?:[^\s@<>]*@)?([^\s<>]+)/i;

/**
 * A header's text without its comments and quoted strings. A sender's own words reach them (an envelope address, a HELO name) and
 * may spell `; dmarc=pass`. A quote groups inside a comment too: a server may copy an address there as it came.
 */
function bare(value: string): string {
	let out = "";
	let depth = 0;
	let quoted = false;
	for (let at = 0; at < value.length; at += 1) {
		const char = value[at];
		if (char === "\\" && (quoted || depth > 0)) at += 1;
		else if (char === '"') quoted = !quoted;
		else if (quoted) continue;
		else if (char === "(") depth += 1;
		else if (char === ")") depth = Math.max(0, depth - 1);
		else if (depth === 0) out += char;
	}
	return out;
}

const domainOf = (address: string): string => address.slice(address.lastIndexOf("@") + 1).toLowerCase().replace(/\.$/, "");

/** Each DMARC result of an Authentication-Results header: whether it passed, and the domain it names. */
function dmarcOf(value: string): { passed: boolean; domain: string | null }[] {
	return bare(value)
		.split(";")
		.flatMap((part) => {
			const found = DMARC_RESULT.exec(part);
			if (!found) return [];
			const named = CHECKED_FROM.exec(found[2] ?? "")?.[1];
			return [{ passed: found[1]?.toLowerCase() === "pass", domain: named ? domainOf(named) : null }];
		});
}

/**
 * A provider must strip inbound headers claiming its own authserv-id (RFC 8601 section 5). Bind each exact login host to the ids
 * it protects. A mailbox address gives no such assurance. Exchange Online (outlook.office365.com) is not here on purpose: it
 * writes its results under no authserv-id, or under names of its receiving hosts that differ by organization, and promises to
 * strip none of them on the way in. A host with no id here is checked by Mailvalet itself (src/mail/sender-check.ts).
 */
const KNOWN = new Map<string, string[]>([
	["imap.gmail.com", ["mx.google.com"]],
	["imap.googlemail.com", ["mx.google.com"]],
	["imap.fastmail.com", ["messagingengine.com"]],
	["api.fastmail.com", ["messagingengine.com"]],
	["imap.mail.me.com", ["icloud.com"]],
	["imap.mail.yahoo.com", ["yahoo.com"]],
]);

/** An authserv-id TRUSTED_AUTHSERV_IDS may name, lowercased. */
export const AUTHSERV_ID = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

export function trustOf(serverHost: string, configured = ""): readonly string[] {
	const host = serverHost.toLowerCase();
	const ids = configured.toLowerCase().split(",").flatMap((entry) => {
		const [login, id, ...extra] = entry.trim().split("=");
		return login === host && id && !extra.length && AUTHSERV_ID.test(id) ? [id] : [];
	});
	return ids.length ? ids : KNOWN.get(host) ?? [];
}

/** The server a result says checked the mail (RFC 8601 2.2 authserv-id): the first word, before the first `;`. Null when the header names none. */
function checkedBy(value: string): string | null {
	const named = bare(value).split(";")[0]?.trim().toLowerCase() ?? "";
	return /^([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:\s+[0-9]+)?$/.exec(named)?.[1] ?? null;
}

/**
 * True when the mailbox's own server (`trusted`, from `trustOf`) says `dmarc=pass` for the domain of every address in `from`.
 * Without headers, without that result, with a result under another server's name, or with a second result that says otherwise,
 * the sender is unverified.
 */
export function senderVerified(headers: readonly Header[] | undefined, from: readonly string[], trusted: readonly string[]): boolean {
	if (!headers || from.length !== 1 || trusted.length === 0) return false;
	const domains = from.map(domainOf);
	let hops = 0;
	for (const header of headers) {
		const name = header.name.toLowerCase();
		if (name === "received" && FROM_OUTSIDE.test(header.value)) hops += 1;
		if (name !== "authentication-results") continue;
		if (hops > OUTSIDE_HOPS_ABOVE) return false;
		const by = checkedBy(header.value);
		if (!by || !trusted.includes(by)) return false;
		const results = dmarcOf(header.value);
		return results.length === 1 && results.every((one) => one.passed && one.domain !== null && domains.every((domain) => domain === one.domain));
	}
	return false;
}
