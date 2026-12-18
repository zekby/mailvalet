// A relay for one domain whose mail comes to its owner's own Cloudflare account (README.md). Email Routing hands each mail to this
// Worker, and it posts the mail as it came to the domain's door on a Mailvalet copy, with the envelope, the time and the body's
// SHA-256, signed with HMAC-SHA256 under the domain's relay secret. What the door answers is what the sending server is told:
// 2xx taken, 422 turned away for good, anything else a later try. The relay keeps nothing and writes no log.

export type Env = { MAILVALET_INBOUND: string; RELAY_SECRET: string };

/** The part of Cloudflare's ForwardableEmailMessage this relay reads. */
export type Mail = { readonly from: string; readonly to: string; readonly raw: ReadableStream<Uint8Array>; setReject(reason: string): void };

type Post = (url: string, init: RequestInit) => Promise<Response>;

const SIGNED_AS = "mailvalet-relay-v1";
const TURNED_AWAY = 422;
const REASON_MAX = 200;

const base64url = (bytes: ArrayBuffer): string => {
	let text = "";
	for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte);
	return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};

async function signatureOf(secret: string, signed: string): Promise<string> {
	const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	return base64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signed)));
}

async function reasonOf(answer: Response): Promise<string> {
	const said = (await answer.json().catch(() => null)) as { reject?: unknown } | null;
	return typeof said?.reject === "string" ? said.reject.slice(0, REASON_MAX) : "This address takes no such mail.";
}

/**
 * Posts one mail to the door. A throw is a later try: Email Routing answers the sending server with a temporary failure, and it
 * tries again. The envelope is percent-encoded, since an SMTPUTF8 address is no header value; the signature covers it as sent.
 */
export async function relay(mail: Mail, env: Env, now = Math.floor(Date.now() / 1000), send: Post = fetch): Promise<void> {
	if (!env.MAILVALET_INBOUND.startsWith("https://") || !env.RELAY_SECRET) throw new Error("MAILVALET_INBOUND or RELAY_SECRET is not set.");
	const body = await new Response(mail.raw).arrayBuffer();
	const at = String(now);
	const from = encodeURIComponent(mail.from);
	const to = encodeURIComponent(mail.to);
	const digest = base64url(await crypto.subtle.digest("SHA-256", body));
	const signature = await signatureOf(env.RELAY_SECRET, [SIGNED_AS, at, from, to, digest].join("\n"));
	const headers = {
		"content-type": "message/rfc822",
		"x-mailvalet-at": at,
		"x-mailvalet-from": from,
		"x-mailvalet-to": to,
		"x-mailvalet-digest": digest,
		"x-mailvalet-signature": signature,
	};
	const answer = await send(env.MAILVALET_INBOUND, { method: "POST", headers, body, redirect: "manual" });
	if (answer.ok) return;
	if (answer.status === TURNED_AWAY) return mail.setReject(await reasonOf(answer));
	throw new Error(`The Mailvalet door answered ${answer.status}. Try again later.`);
}

export default { email: (mail: Mail, env: Env): Promise<void> => relay(mail, env) };
