// The relay door end to end with the relay Worker of deploy/cloudflare-email-relay/: a signed post is checked for DKIM and written
// once; a wrong signature, a stale or changed post, and a door that is not the domain's are turned back.
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { type Mail, relay } from "../../../deploy/cloudflare-email-relay/src/index.ts";
import { type Fixture, fixture, NOW as SIGNED_AT, standIn } from "../../../scripts/compat/fixture.ts";
import { digestOf, macOf } from "../../core/crypto.ts";
import { sealProvider } from "../../domains/config.ts";
import { ADDRESS, deliverTo, type GateRig, gateMail, gateRig, ownDomain } from "../../testing/gate.ts";
import { opens } from "../inbound.ts";
import { RELAY_HEADERS, relayDoor, relayKey, relaySigned } from "./relay.ts";

const AT = Math.floor(SIGNED_AT.getTime() / 1000);
const SECRET = "relay-secret-of-the-domain-0123456789";
const DOOR = "https://mailvalet.example/api/inbound/relay/d1";
const SENDER = "orders@shop.example.com";
let fx: Fixture;
let r: GateRig;
const real = globalThis.fetch;

beforeAll(async () => {
	fx = await fixture();
});

beforeEach(async () => {
	r = await gateRig({});
	ownDomain(r, "relay", await sealProvider(r.env, "d1", { kind: "relay", secret: SECRET }));
	const answer = standIn(fx.records);
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => answer(new Request(input, init))) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = real;
});

type Sent = Mail & { rejected: string | null };
const mailOf = (raw: string, to = ADDRESS): Sent => {
	const one: Sent = {
		from: SENDER,
		to,
		raw: new Response(raw).body as ReadableStream<Uint8Array>,
		rejected: null,
		setReject: (reason) => {
			one.rejected = reason;
		},
	};
	return one;
};
const door = (domainId = "d1", now = AT) => async (url: string, init: RequestInit) => relayDoor(r.env, domainId, new Request(url, init), now, r.opener);
const relayed = (one: Sent, secret = SECRET) => relay(one, { MAILVALET_INBOUND: DOOR, RELAY_SECRET: secret }, AT, door());

/** A post made by hand: `signedBody` is the body the digest is of. */
async function post(body: string, more: { at?: number; to?: string; secret?: string; signedBody?: string; domainId?: string } = {}): Promise<Response> {
	const at = String(more.at ?? AT);
	const from = encodeURIComponent(SENDER);
	const to = encodeURIComponent(more.to ?? ADDRESS);
	const digest = await digestOf(new TextEncoder().encode(more.signedBody ?? body));
	const signature = await macOf(await relayKey(more.secret ?? SECRET), relaySigned(at, from, to, digest));
	const headers = { [RELAY_HEADERS.at]: at, [RELAY_HEADERS.from]: from, [RELAY_HEADERS.to]: to, [RELAY_HEADERS.digest]: digest, [RELAY_HEADERS.signature]: signature };
	return door(more.domainId)(DOOR, { method: "POST", headers, body });
}

test("a mail the relay Worker posts is checked for DKIM and written; posted again, it is written once", async () => {
	await relayed(mailOf(fx.signed));
	await relayed(mailOf(fx.signed));
	expect(r.landing.stored.length).toBe(1);
	expect(r.opened()).toBe(1);
	const replay = await post(fx.signed);
	expect(replay.status).toBe(200);
	expect(r.landing.stored.length).toBe(1);
});

test("a mail changed after signing, and an address the domain does not have, are turned away at the relay", async () => {
	const changed = mailOf(fx.tampered);
	await relayed(changed);
	expect(changed.rejected).toBe("This address does not take mail from this sender.");
	const nobody = mailOf(fx.signed, "nobody@agents.example.com");
	await relayed(nobody);
	expect(nobody.rejected).toBe("No such address.");
	const elsewhere = await post(fx.signed, { to: "bot@other.example" });
	expect(elsewhere.status).toBe(422);
	expect(r.landing.stored.length).toBe(0);
});

test("a wrong secret, a stale time and a changed body are turned back, and the relay tells the sender to try later", async () => {
	await expect(relayed(mailOf(fx.signed), "another-secret-of-someone-0123456789")).rejects.toThrow("401");
	expect((await post(fx.signed, { at: AT - 301 })).status).toBe(401);
	expect((await post(fx.signed, { at: AT + 301 })).status).toBe(401);
	expect((await post(fx.signed, { signedBody: fx.tampered })).status).toBe(400);
	const unsigned = await door()(DOOR, { method: "POST", body: fx.signed });
	expect(unsigned.status).toBe(401);
	expect(r.landing.stored.length).toBe(0);
});

test("each door takes only its own domains: a relay domain gets nothing through Email Routing or another domain's relay", async () => {
	expect(await deliverTo(r, ADDRESS, gateMail())).toEqual({ reject: "No such address." });
	expect((await post(fx.signed, { domainId: "d2" })).status).toBe(404);
	r.db.sqlite.prepare("UPDATE inbox_domain SET provider = 'cloudflare' WHERE id = 'd1'").run();
	expect((await post(fx.signed)).status).toBe(404);
	const binding = { bound: "i", shared: null, pausedAt: null, domainId: "d1", domainName: "a.example", domainOwner: "u", ownership: "verified", sending: "off", domainProvider: "relay", domainCarrier: "cloudflare" };
	expect(opens({ kind: "relay", domainId: "d1" }, binding)).toBe(true);
	expect(opens({ kind: "relay", domainId: "d2" }, binding)).toBe(false);
	expect(opens({ kind: "resend", domainId: "d1" }, binding)).toBe(false);
	expect(opens({ kind: "mta" }, binding)).toBe(false);
	expect(opens({ kind: "cloudflare" }, binding)).toBe(false);
	expect(opens({ kind: "relay", domainId: "d1" }, { ...binding, shared: "a.example", domainId: null, domainProvider: null })).toBe(false);
});

test("a sender's domain that cannot be checked now is a later try, not a refusal", async () => {
	globalThis.fetch = (async () => new Response(null, { status: 500 })) as unknown as typeof fetch;
	const later = mailOf(fx.signed);
	await expect(relayed(later)).rejects.toThrow("503");
	expect(later.rejected).toBeNull();
	expect(r.landing.stored.length).toBe(0);
});
