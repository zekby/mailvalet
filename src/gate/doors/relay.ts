// The door of a `relay` domain: the person's own relay Worker (deploy/cloudflare-email-relay/) takes the mail from Email Routing on
// their Cloudflare account and posts it here as it came, with the envelope, the time and the body's SHA-256, all signed with
// HMAC-SHA256 under the domain's relay secret (src/domains/setup.ts). The signature is checked before the body is read; a post
// more than SKEW_SECONDS off is turned back, and one handed over again is the same mail to the gate's claim, written once. The
// envelope's recipient must be on this domain. The envelope comes percent-encoded, since an SMTPUTF8 address is no header value.
// The relay writes no Authentication-Results the gate trusts: DKIM is checked here.
import { bytesWithin } from "../../core/bounded.ts";
import { digestOf, macHolds } from "../../core/crypto.ts";
import type { Env } from "../../core/env.ts";
import { openProvider } from "../../domains/config.ts";
import { domainOf } from "../../domains/names.ts";
import { baseOf } from "../address.ts";
import { DKIM_CHECK } from "../inbound.ts";
import { GATE_BYTES_MAX } from "../limits.ts";
import { NO_SUCH, type Opener, receive } from "../receive.ts";
import { answerOf, said } from "./answer.ts";

/** The headers a relay signs with, beside the mail it posts as the body. */
export const RELAY_HEADERS = { at: "x-mailvalet-at", from: "x-mailvalet-from", to: "x-mailvalet-to", digest: "x-mailvalet-digest", signature: "x-mailvalet-signature" } as const;
/** How far a relay's clock may be from this copy's. */
export const SKEW_SECONDS = 300;
const AT = /^\d{1,12}$/;
const FIELD_MAX = 512;

/** What the relay signs: the time, the envelope as sent in the headers, and the body's SHA-256 (base64url). */
export const relaySigned = (at: string, from: string, to: string, digest: string): string => `mailvalet-relay-v1\n${at}\n${from}\n${to}\n${digest}`;

export const relayKey = (secret: string): Promise<CryptoKey> => crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

const decoded = (field: string): string | null => {
	try {
		return decodeURIComponent(field);
	} catch {
		return null;
	}
};

export async function relayDoor(env: Env, domainId: string, request: Request, now: number, opener?: Opener): Promise<Response> {
	const [at, from, to, digest, signature] = Object.values(RELAY_HEADERS).map((name) => (request.headers.get(name) ?? "").slice(0, FIELD_MAX));
	if (!at || !AT.test(at) || Math.abs(now - Number(at)) > SKEW_SECONDS || !to || !digest || !signature) return said(401, "unsigned");
	const row = await env.DB.prepare("SELECT name, provider, config_enc AS sealed FROM inbox_domain WHERE id = ?1").bind(domainId).first<{ name: string; provider: string; sealed: string | null }>();
	const config = row?.provider === "relay" ? await openProvider(env, domainId, row.sealed) : null;
	if (!row || config?.kind !== "relay") return said(404, "no_relay");
	if (!(await macHolds(await relayKey(config.secret), relaySigned(at, from ?? "", to, digest), signature))) return said(401, "unsigned");
	const recipient = decoded(to);
	if (recipient === null || domainOf(baseOf(recipient) ?? "") !== row.name) return answerOf([{ reject: NO_SUCH }]);
	const bytes = await bytesWithin(request, GATE_BYTES_MAX);
	if (bytes !== null && (await digestOf(bytes)) !== digest) return said(400, "digest");
	const door = { kind: "relay", domainId } as const;
	return answerOf([await receive(env, { to: recipient, raw: bytes ?? new Uint8Array(0), size: bytes?.byteLength ?? GATE_BYTES_MAX + 1, door, sender: DKIM_CHECK }, now, opener)]);
}
