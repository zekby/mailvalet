// The standalone server's way out. On Workers the runtime reaches public addresses only (`global_fetch_strictly_public`, and its
// sockets). Bun reaches whatever its host reaches, so here every fetch and every mail socket looks the name up, refuses an address
// that is not public, and connects to the address it checked: a second lookup cannot give another one.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

/** What ipaddr.js names an address that is in none of the IANA special-purpose registries' ranges. */
const PUBLIC_RANGE = "unicast";
/** IPv4-compatible addresses (`::a.b.c.d`, RFC 4291 2.5.5.1): deprecated, in no ipaddr.js range, and the address inside may be a private one. */
const IPV4_COMPATIBLE = ipaddr.parseCIDR("::/96");

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 20;
/** Headers that describe a body, dropped when a redirect turns the request into a GET. */
const BODY_HEADERS = ["content-type", "content-length", "content-encoding", "content-language", "content-location"];

export type Found = { address: string; family: number };
export type Lookup = (host: string) => Promise<Found[]>;
/** One request on the wire, to an address. `tls.serverName` is the name the certificate is checked against. */
export type Send = (url: string, init: RequestInit) => Promise<Response>;
/** This copy's own origin, answered inside the process. */
export type Own = { origin: string; answer: (request: Request) => Response | Promise<Response> };

const systemLookup: Lookup = (host) => lookup(host, { all: true });

/** A host that has no public address. `code` reads as a failed connection to the mail code (src/imap/fault.ts). */
export class NotPublic extends Error {
	readonly code = "EHOSTUNREACH";
	constructor() {
		super("The host has no public address.");
		this.name = "NotPublic";
	}
}

const unbracketed = (host: string): string => (host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host);

/** Whether an address, v4 or v6, is one any outsider reaches. Anything that is not an address is not. */
export function isPublicAddress(address: string): boolean {
	// A zone (`fe80::1%eth0`) names a link of this machine.
	if (isIP(address) === 0 || address.includes("%")) return false;
	const parsed = ipaddr.parse(address);
	return parsed.range() === PUBLIC_RANGE && !(parsed.kind() === "ipv6" && parsed.match(IPV4_COMPATIBLE));
}

/** The public address to reach a host at: itself when it is one, else the first public address of its name, IPv4 first. */
export async function publicAddressOf(host: string, find: Lookup = systemLookup): Promise<string> {
	const bare = unbracketed(host);
	if (isIP(bare)) {
		if (!isPublicAddress(bare)) throw new NotPublic();
		return bare;
	}
	const open = (await find(bare)).filter((one) => isPublicAddress(one.address)).sort((a, b) => a.family - b.family);
	const first = open[0];
	if (!first) throw new NotPublic();
	return first.address;
}

/**
 * A fetch that reaches public addresses only, at every redirect it follows too. The body is read whole first, so a redirect can
 * send it again. A request to this copy's own origin never leaves the process.
 */
export function publicFetch(options: { send?: Send; find?: Lookup; own?: Own } = {}): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> {
	// Read now: after this fetch takes the place of the global one, `fetch` would name itself.
	const wire = fetch;
	const send: Send = options.send ?? ((url, init) => wire(url, init));
	const { find, own } = options;

	async function reach(url: URL, method: string, headers: Headers, body: ArrayBuffer | undefined, signal: AbortSignal): Promise<Response> {
		const sent = new Headers(headers);
		if (own && url.origin === own.origin) {
			sent.delete("host");
			return own.answer(new Request(url.href, { method, headers: sent, body, redirect: "manual", signal }));
		}
		const address = await publicAddressOf(url.hostname, find);
		const target = new URL(url.href);
		target.hostname = isIP(address) === 6 ? `[${address}]` : address;
		sent.set("host", url.host);
		const named = url.protocol === "https:" && isIP(unbracketed(url.hostname)) === 0;
		const init = { method, headers: sent, body, redirect: "manual" as const, signal, ...(named ? { tls: { serverName: url.hostname } } : {}) };
		const response = await send(target.href, init as RequestInit);
		// The caller asked for the name, and reads the answer as coming from it.
		Object.defineProperty(response, "url", { value: url.href });
		return response;
	}

	return async (input, init) => {
		const first = new Request(input, init);
		const headers = new Headers(first.headers);
		let method = first.method;
		let body = first.body ? await first.arrayBuffer() : undefined;
		let url = new URL(first.url);
		for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
			if (url.protocol !== "http:" && url.protocol !== "https:") throw new TypeError("Only http and https leave this server.");
			const response = await reach(url, method, headers, body, first.signal);
			const location = REDIRECTS.has(response.status) ? response.headers.get("location") : null;
			if (!location || first.redirect === "manual") return response;
			if (first.redirect !== "follow") throw new TypeError("The server answered with a redirect.");
			await response.body?.cancel().catch(() => undefined);
			const status = response.status;
			if ((status === 303 && method !== "GET" && method !== "HEAD") || ((status === 301 || status === 302) && method === "POST")) {
				method = "GET";
				body = undefined;
				for (const name of BODY_HEADERS) headers.delete(name);
			}
			const next = new URL(location, url);
			if (next.origin !== url.origin) {
				headers.delete("authorization");
				headers.delete("cookie");
			}
			url = next;
		}
		throw new TypeError("The server redirects too often.");
	};
}
