// DNS over HTTPS, the JSON form of Cloudflare's resolver: a Worker has no resolver of its own. Mailbox discovery
// (src/mailboxes/discover.ts) and domain checks (src/domains/check.ts) ask through here.
import { jsonWithin } from "./bounded.ts";

export const DOH = "https://cloudflare-dns.com/dns-query";
export const RECORD = { A: 1, NS: 2, CNAME: 5, MX: 15, TXT: 16, AAAA: 28, SRV: 33 } as const;
export type RecordType = keyof typeof RECORD;

/** RCODE 0 and 3 (RFC 1035 4.1.1): the name has records, or no such name. Anything else the resolver could not answer. */
export const FOUND = 0;
export const NO_SUCH_NAME = 3;
/** An answer is a few short records: past this it is not read. */
const ANSWER_BYTES_MAX = 262_144;
const LOOKUP_MS = 8_000;

/** `status`: the RCODE. `data`: each record of the asked type, as the resolver writes it. */
export type Answer = { status: number; data: string[] };

type DohJson = { Status?: number; Answer?: { type: number; data: string }[] };

/** The records of one type at `name`; null when the resolver did not answer. */
export async function lookup(name: string, type: RecordType, signal: AbortSignal = AbortSignal.timeout(LOOKUP_MS)): Promise<Answer | null> {
	const response = await fetch(`${DOH}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: "application/dns-json" }, signal }).catch(() => null);
	if (!response?.ok) return null;
	const answer = (await jsonWithin(response, ANSWER_BYTES_MAX)) as DohJson | null;
	if (!answer) return null;
	return { status: answer.Status ?? FOUND, data: (answer.Answer ?? []).filter((one) => one.type === RECORD[type]).map((one) => one.data) };
}

/** One TXT record's text: its quoted strings joined (RFC 7208 3.3), escapes undone. */
export function txtOf(data: string): string {
	const strings = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => (match[1] ?? "").replace(/\\(.)/g, "$1"));
	return strings.length > 0 ? strings.join("") : data;
}

/** A host name as DNS data names it: lowercased, no root dot. */
export const hostOf = (text: string): string => text.replace(/\.$/, "").toLowerCase();

/** The hosts of MX data ("preference host"), the first choice first. */
export function exchangersIn(data: readonly string[]): string[] {
	return data
		.map((one) => one.trim().split(/\s+/))
		.sort((a, b) => Number(a[0]) - Number(b[0]))
		.flatMap((parts) => (parts[1] ? [hostOf(parts[1])] : []))
		.filter((host) => host !== "");
}
