// The domain routes of /api/panel as the browser calls them, and the inbound doors mounted beside them: a domain added with the
// hint that its mail goes elsewhere, a relay whose secret is told once, sending set and dropped, the setup links, and a setup in
// the person's own Cloudflare with a one-time token.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { RECORD, type RecordType } from "../core/dns.ts";
import { CLOUDFLARE_API } from "../domains/cloudflare-api.ts";
import { json, signIn, type World, world } from "../testing/app.ts";
import { CF_TOKEN, cloudflareFake } from "../testing/cloudflare.ts";

const EMAIL = "sam@example.com";
let w: World;
let dns: Map<string, string[]>;
let before: typeof fetch;

beforeEach(() => {
	w = world();
	dns = new Map([["MX example.com", ["10 mx.mailhost.net."]]]);
	before = globalThis.fetch;
	const jmap = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.host !== "cloudflare-dns.com") return jmap(input, init);
		const type = url.searchParams.get("type") as RecordType;
		const data = dns.get(`${type} ${url.searchParams.get("name")}`);
		return Response.json({ Status: data ? 0 : 3, Answer: (data ?? []).map((one) => ({ type: RECORD[type], data: one })) });
	}) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = before;
});

type View = { id: string; provider: string; endpoint: string | null; apexConflict: unknown; sending: string };

test("a copy with INBOX_COPY_ROUTING on offers its own Cloudflare as a provider and a carrier", async () => {
	w = world({ INBOX_COPY_ROUTING: "on" });
	const cookie = await signIn(w, EMAIL);
	const list = (await (await w.ask("/api/panel/domains", { headers: { cookie } })).json()) as { providers: string[]; carriers: string[] };
	expect(list).toMatchObject({ providers: ["cloudflare", "relay", "resend"], carriers: ["cloudflare", "smtp", "resend"] });
});

test("a domain is added with no provider and its apex hint, set to a relay whose secret is told once, and its sending set and dropped", async () => {
	const cookie = await signIn(w, EMAIL);
	const list = (await (await w.ask("/api/panel/domains", { headers: { cookie } })).json()) as { providers: string[]; carriers: string[] };
	expect(list).toMatchObject({ providers: ["relay", "resend"], carriers: ["smtp", "resend"] });
	const added = await w.ask("/api/panel/domains", json(cookie, "POST", { name: "example.com" }));
	const view = (await added.json()) as View;
	expect(view).toMatchObject({ provider: "none", endpoint: null });
	expect(view.apexConflict).toEqual({ hosts: ["mx.mailhost.net"], suggest: "agents.example.com" });
	expect((await w.ask(`/api/panel/domains/${view.id}/provider`, json(cookie, "PUT", { provider: "cloudflare" }))).status).toBe(422);
	expect((await w.ask(`/api/panel/domains/${view.id}/provider`, json(cookie, "PUT", { provider: "none" }))).status).toBe(400);
	const set = await w.ask(`/api/panel/domains/${view.id}/provider`, json(cookie, "PUT", { provider: "relay" }));
	const told = (await set.json()) as { view: View; secret: string };
	expect(told.secret.length).toBeGreaterThanOrEqual(32);
	expect(told.view.endpoint).toBe(`http://localhost:8787/api/inbound/relay/${view.id}`);
	const again = (await (await w.ask(`/api/panel/domains/${view.id}`, { headers: { cookie } })).json()) as View;
	expect(JSON.stringify(again)).not.toContain(told.secret);
	expect((await w.ask(`/api/panel/domains/${view.id}/provider`, json(cookie, "PUT", { provider: "mta" }))).status).toBe(422);
	expect((await w.ask(`/api/panel/domains/${view.id}/provider`, json(cookie, "PUT", { provider: "resend", key: "not-a-key" }))).status).toBe(400);
	const badHost = await w.ask(`/api/panel/domains/${view.id}/sending`, json(cookie, "PUT", { kind: "smtp", host: "192.0.2.1", port: 465, user: "u", password: "p" }));
	expect(badHost.status).toBe(422);
	expect((await w.ask(`/api/panel/domains/${view.id}/sending`, json(cookie, "PUT", { kind: "smtp", host: "smtp.example.com", port: 25, user: "u", password: "p" }))).status).toBe(400);
	expect((await w.ask(`/api/panel/domains/${view.id}/sending`, json(cookie, "PUT", { kind: "cloudflare" }))).status).toBe(422);
	expect((await w.ask(`/api/panel/domains/${view.id}/sending`, json(cookie, "DELETE"))).status).toBe(204);
	expect((await w.ask(`/api/panel/domains/${view.id}/sending/test`, json(cookie, "POST"))).status).toBe(422);
	expect(await (await w.ask(`/api/panel/domains/${view.id}/connect`, json(cookie, "POST"))).json()).toEqual({ dnsHost: null, links: [] });
	expect((await w.ask("/api/panel/domains/nope/provider", json(cookie, "PUT", { provider: "relay" }))).status).toBe(404);
});

test("the doors answer without a session: a relay post unsigned is turned back, and the MTA hook is off here", async () => {
	expect((await w.ask("/api/inbound/relay/d1", { method: "POST", body: "mail" })).status).toBe(401);
	expect((await w.ask("/api/inbound/resend/d1", { method: "POST", body: "{}" })).status).toBe(404);
	expect((await w.ask("/api/inbound/mta", { method: "POST", body: "{}" })).status).toBe(404);
});

test("Set up with Cloudflare: a malformed token is turned back, a catch-all in use asks first (409), and the token is answered nowhere", async () => {
	const zone = "1".repeat(32);
	const cf = cloudflareFake();
	cf.zones.push({ id: zone, name: "example.com" });
	cf.routing.add(zone);
	cf.catchAll.set(zone, { enabled: true, actions: [{ type: "forward", value: ["me@elsewhere.example"] }] });
	const stub = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = input instanceof Request ? input.url : String(input);
		if (!url.startsWith(CLOUDFLARE_API)) return stub(input, init);
		return (await cf.handle(new Request(input, init))) ?? new Response(null, { status: 404 });
	}) as typeof fetch;
	const cookie = await signIn(w, EMAIL);
	const view = (await (await w.ask("/api/panel/domains", json(cookie, "POST", { name: "example.com" }))).json()) as View;
	const path = `/api/panel/domains/${view.id}/cloudflare`;
	expect((await w.ask(path, json(cookie, "POST", { token: "short", setup: "relay" }))).status).toBe(400);
	const asked = await w.ask(path, json(cookie, "POST", { token: CF_TOKEN, setup: "relay" }));
	expect(asked.status).toBe(409);
	expect(await asked.json()).toMatchObject({ error: "catch_all_in_use" });
	const written = await w.ask(path, json(cookie, "POST", { token: CF_TOKEN, setup: "records" }));
	expect(written.status).toBe(200);
	const done = await written.text();
	expect(JSON.parse(done)).toMatchObject({ wrote: 1, script: null, view: { id: view.id } });
	expect(done).not.toContain(CF_TOKEN);
	expect((await w.ask("/api/panel/domains/nope/cloudflare", json(cookie, "POST", { token: CF_TOKEN, setup: "records" }))).status).toBe(404);
});
