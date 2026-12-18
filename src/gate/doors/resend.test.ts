// The Resend door against a stand-in of Resend's API: a webhook counts only with the domain's signature, the mail is fetched again
// with the domain's key and goes only to the envelope's recipients on the domain; what Resend cannot hand over now is a later try.
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Webhook } from "standardwebhooks";
import { type Fixture, fixture, NOW as SIGNED_AT, standIn } from "../../../scripts/compat/fixture.ts";
import { sealProvider } from "../../domains/config.ts";
import { ADDRESS, type GateRig, gateRig, ownDomain } from "../../testing/gate.ts";
import { resendDoor } from "./resend.ts";

const AT = Math.floor(SIGNED_AT.getTime() / 1000);
const SECRET = `whsec_${btoa("0123456789abcdef0123456789abcdef")}`;
const KEY = "re_domainkey_0123456789";
const RAW = "https://files.resend.example/raw/em1";
let fx: Fixture;
let r: GateRig;
/** Requests seen, as `METHOD url` with the key when one was sent. */
let seen: string[];
/** What Resend's API answers for the received mail. */
let stored: { status: number; body: unknown };
let download: number;
const real = globalThis.fetch;

beforeAll(async () => {
	fx = await fixture();
});

beforeEach(async () => {
	r = await gateRig({});
	ownDomain(r, "resend", await sealProvider(r.env, "d1", { kind: "resend", key: KEY, domainId: "rd1", webhookId: "wh1", webhookSecret: SECRET, records: [] }));
	seen = [];
	download = 200;
	stored = { status: 200, body: { object: "email", id: "em1", received_for: [ADDRESS, "Bot+tag@agents.example.com", "someone@else.example"], raw: { download_url: RAW, expires_at: "2026-12-19T10:00:00Z" } } };
	const dns = standIn(fx.records);
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		if (url.origin === "https://cloudflare-dns.com") return dns(request);
		seen.push(`${request.method} ${request.url} ${request.headers.get("authorization") ?? "-"}`);
		if (request.url === "https://api.resend.com/emails/receiving/em1") return Response.json(stored.body, { status: stored.status });
		if (request.url === RAW) return new Response(download === 200 ? fx.signed : null, { status: download });
		return new Response(null, { status: 404 });
	}) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = real;
});

const EVENT = { type: "email.received", created_at: "2026-12-18T10:00:00Z", data: { email_id: "em1", to: ["ceo@agents.example.com"], subject: "Hi" } };

/** Posts `event` to the door, signed with `secret` at `when`. */
async function hook(event: unknown = EVENT, secret = SECRET, when = new Date(), domainId = "d1"): Promise<Response> {
	const payload = JSON.stringify(event);
	const signature = new Webhook(secret).sign("msg_1", when, payload);
	const headers = { "svix-id": "msg_1", "svix-timestamp": String(Math.floor(when.getTime() / 1000)), "svix-signature": signature };
	return resendDoor(r.env, domainId, new Request("https://mailvalet.example/api/inbound/resend/d1", { method: "POST", headers, body: payload }), AT, r.opener);
}

test("a signed webhook fetches the mail again with the domain's key and delivers it once, only to the envelope's recipients here", async () => {
	const answer = await hook();
	expect(answer.status).toBe(200);
	expect(r.landing.stored.length).toBe(1);
	expect(seen).toEqual([`GET https://api.resend.com/emails/receiving/em1 Bearer ${KEY}`, `GET ${RAW} -`]);
	// The To header named in the webhook is no recipient: a mail for no inbox here is taken by Resend and written nowhere.
	stored.body = { ...(stored.body as object), received_for: ["ceo@agents.example.com"] };
	expect((await hook()).status).toBe(200);
	expect(r.landing.stored.length).toBe(1);
});

test("a webhook without the domain's signature, or signed long ago, is turned back before anything is fetched", async () => {
	expect((await hook(EVENT, `whsec_${btoa("another-secret-of-someone-else!!")}`)).status).toBe(401);
	expect((await hook(EVENT, SECRET, new Date(Date.now() - 10 * 60 * 1000))).status).toBe(401);
	const bare = await resendDoor(r.env, "d1", new Request("https://mailvalet.example/x", { method: "POST", body: JSON.stringify(EVENT) }), AT, r.opener);
	expect(bare.status).toBe(401);
	expect(seen).toEqual([]);
});

test("a mail Resend cannot hand over now is a later try; another event is taken and fetches nothing", async () => {
	stored = { status: 500, body: { statusCode: 500, name: "application_error", message: "down" } };
	expect((await hook()).status).toBe(503);
	stored = { status: 200, body: { object: "email", id: "em1", received_for: [ADDRESS], raw: null } };
	expect((await hook()).status).toBe(503);
	stored = { status: 200, body: { object: "email", id: "em1", received_for: [ADDRESS], raw: { download_url: "http://files.resend.example/raw/em1" } } };
	expect((await hook()).status).toBe(503);
	stored = { status: 200, body: { object: "email", id: "em1", received_for: [ADDRESS], raw: { download_url: RAW } } };
	download = 404;
	expect((await hook()).status).toBe(503);
	expect(r.landing.stored.length).toBe(0);
	seen = [];
	expect((await hook({ type: "email.sent", created_at: "2026-12-18T10:00:00Z", data: { email_id: "em1" } })).status).toBe(200);
	expect(seen).toEqual([]);
});

test("a mail turned away is not sent back to Resend as a failure, and the door is only for resend domains", async () => {
	stored.body = { object: "email", id: "em1", received_for: [ADDRESS], raw: { download_url: RAW } };
	const changed = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		return request.url === RAW ? new Response(fx.tampered) : changed(request);
	}) as typeof fetch;
	expect((await hook()).status).toBe(200);
	expect(r.landing.stored.length).toBe(0);
	expect((await hook(EVENT, SECRET, new Date(), "d2")).status).toBe(404);
	r.db.sqlite.prepare("UPDATE inbox_domain SET provider = 'relay' WHERE id = 'd1'").run();
	expect((await hook()).status).toBe(404);
});
