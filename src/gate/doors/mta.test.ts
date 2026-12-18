// The MTA hook door as Stalwart's MTA Hooks call it: off unless set, signed in with GATE_HOOK_KEY, an unknown address turned away at
// RCPT, and at DATA the mail written by the gate and discarded by the MTA, turned away, or left for a later try.
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { type Fixture, fixture, NOW as SIGNED_AT, standIn } from "../../../scripts/compat/fixture.ts";
import { MailServerError } from "../../mail/server.ts";
import { ADDRESS, type GateRig, gateRig, INBOX, ownDomain } from "../../testing/gate.ts";
import { testEnv } from "../../testing/mcp.ts";
import { mtaDoor } from "./mta.ts";

const AT = Math.floor(SIGNED_AT.getTime() / 1000);
const KEY = "hook-key-of-this-copy-0123456789";
const ON = { INBOX_MX: "mx1.mail.example.net", GATE_HOOK_KEY: KEY };
const BASIC = `Basic ${btoa(`mailvalet:${KEY}`)}`;
let fx: Fixture;
let r: GateRig;
const real = globalThis.fetch;

beforeAll(async () => {
	fx = await fixture();
});

beforeEach(async () => {
	r = await gateRig({});
	ownDomain(r, "mta", null, ON);
	const answer = standIn(fx.records);
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => answer(new Request(input, init))) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = real;
});

/** The mail as Stalwart hands it at DATA: each header's value as written after the colon, and the body apart. */
function messageOf(raw: string) {
	const end = raw.indexOf("\r\n\r\n");
	const fields = raw
		.slice(0, end + 2)
		.split(/\r\n(?![ \t])/)
		.filter(Boolean);
	const headers = fields.map((field): [string, string] => [field.slice(0, field.indexOf(":")), `${field.slice(field.indexOf(":") + 1)}\r\n`]);
	return { headers, serverHeaders: [], contents: raw.slice(end + 4), size: raw.length };
}

const hook = (body: unknown, authorization: string | null = BASIC) =>
	mtaDoor(r.env, new Request("https://mailvalet.example/api/inbound/mta", { method: "POST", headers: authorization ? { authorization } : {}, body: JSON.stringify(body) }), AT, r.opener);
const rcpt = (...to: string[]) => ({ context: { stage: "rcpt" }, envelope: { from: { address: "orders@shop.example.com" }, to: to.map((address) => ({ address })) } });
const data = (raw: string, ...to: string[]) => ({ ...rcpt(...to), context: { stage: "data" }, message: messageOf(raw) });
const answered = async (response: Promise<Response>) => (await response).json();

test("the hook is off until INBOX_MX and GATE_HOOK_KEY are set, and takes only GATE_HOOK_KEY", async () => {
	r.env = testEnv(r.db, { INBOX_MX: "mx1.mail.example.net" });
	expect((await hook(rcpt(ADDRESS))).status).toBe(404);
	r.env = testEnv(r.db, { GATE_HOOK_KEY: KEY });
	expect((await hook(rcpt(ADDRESS))).status).toBe(404);
	r.env = testEnv(r.db, ON);
	expect((await hook(rcpt(ADDRESS), null)).status).toBe(401);
	expect((await hook(rcpt(ADDRESS), `Basic ${btoa("mailvalet:wrong-key")}`)).status).toBe(401);
	expect((await hook(rcpt(ADDRESS), "Bearer wrong-key")).status).toBe(401);
	expect(await answered(hook(rcpt(ADDRESS), `Bearer ${KEY}`))).toEqual({ action: "accept" });
	expect((await hook({ context: { stage: "unknown" } })).status).toBe(400);
});

test("at RCPT an address that is no open inbox of an mta domain is turned away", async () => {
	expect(await answered(hook(rcpt(ADDRESS)))).toEqual({ action: "accept" });
	expect(await answered(hook(rcpt(ADDRESS, "bot+news@agents.example.com")))).toEqual({ action: "accept" });
	const away = { action: "reject", response: { status: 550, enhanced_status: "5.1.1", message: "No such address." } };
	expect(await answered(hook(rcpt(ADDRESS, "nobody@agents.example.com")))).toEqual(away);
	r.db.sqlite.prepare("UPDATE inbox_binding SET paused_at = 1 WHERE mailbox_id = ?1").run(INBOX);
	expect(await answered(hook(rcpt(ADDRESS)))).toEqual(away);
	r.db.sqlite.prepare("UPDATE inbox_binding SET paused_at = NULL WHERE mailbox_id = ?1").run(INBOX);
	r.db.sqlite.prepare("UPDATE inbox_domain SET provider = 'cloudflare' WHERE id = 'd1'").run();
	expect(await answered(hook(rcpt(ADDRESS)))).toEqual(away);
	expect(await answered(hook({ context: { stage: "ehlo" } }))).toEqual({ action: "accept" });
});

test("at DATA a signed mail is written once and the MTA discards its copy; a changed one is turned away", async () => {
	expect(await answered(hook(data(fx.signed, ADDRESS, "Bot+tag@agents.example.com")))).toEqual({ action: "discard" });
	expect(r.landing.stored.length).toBe(1);
	expect(await answered(hook(data(fx.signed, ADDRESS)))).toEqual({ action: "discard" });
	expect(r.landing.stored.length).toBe(1);
	const changed = await answered(hook(data(fx.tampered, ADDRESS)));
	expect(changed).toEqual({ action: "reject", response: { status: 550, enhanced_status: "5.1.1", message: "This address does not take mail from this sender." } });
	expect(r.landing.stored.length).toBe(1);
});

test("at DATA a landing server that does not answer is a later try, a 451", async () => {
	r.landing.deliver = async () => {
		throw new MailServerError("unreachable", "The mail server did not answer.");
	};
	expect(await answered(hook(data(fx.signed, ADDRESS)))).toEqual({ action: "reject", response: { status: 451, enhanced_status: "4.3.0", message: "This address cannot take mail now. Try again later." } });
	expect(r.landing.stored.length).toBe(0);
});
