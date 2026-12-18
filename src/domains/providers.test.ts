// Setting how an own domain gets its mail, against stand-ins of DNS and Resend: none at first, a relay's secret made new each time, a
// Resend domain and webhook made in the person's account and taken out after, this copy's Cloudflare and MTA only where set, and
// where the records are set.
import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Env } from "../core/env.ts";
import { RECORD, type RecordType } from "../core/dns.ts";
import { addUser, createD1, type Shim } from "../testing/d1.ts";
import { testEnv } from "../testing/mcp.ts";
import { CONNECT_URL, RESEND_MX, RESEND_TEST_KEY, type ResendFake, resendFake } from "../testing/resend.ts";
import { openProvider } from "./config.ts";
import { connectOf } from "./connect.ts";
import { carriersOn, providersOn } from "./names.ts";
import { CLOUDFLARE_MX } from "./providers.ts";
import { PROVIDER_BODY, setProvider } from "./setup.ts";
import { addDomain, domainView } from "./store.ts";

const NOW = 1_800_000_000;
const USER = "u1";
const NAME = "agents.example.com";
const ON = { INBOX_MX: "mx1.mail.example.net,mx2.mail.example.net", GATE_HOOK_KEY: "hook-key-0123456789abcdef" };
let db: Shim;
let env: Env;
let id: string;
let resend: ResendFake;
/** What the stand-in resolver answers: `TYPE name` to record data. */
let dns: Map<string, string[]>;
/** What the DNS host's Domain Connect API answers for its settings. */
let settings: Record<string, string>;
const real = globalThis.fetch;

beforeEach(async () => {
	db = createD1();
	addUser(db, USER);
	env = testEnv(db);
	const added = await addDomain(env, USER, NAME, NOW);
	id = "id" in added ? added.id : "";
	resend = resendFake();
	dns = new Map();
	settings = { providerName: "dnshost", providerDisplayName: "DNS Host", urlControlPanel: "https://panel.dnshost.net/domains/%domain%/dns" };
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		if (url.host === "cloudflare-dns.com") {
			const type = url.searchParams.get("type") as RecordType;
			const data = dns.get(`${type} ${url.searchParams.get("name")}`);
			return Response.json({ Status: data ? 0 : 3, Answer: (data ?? []).map((one) => ({ type: RECORD[type], data: one })) });
		}
		if (request.url === "https://api.dnshost.net/dc/v2/example.com/settings") return Response.json(settings);
		return resend.handle(request) ?? new Response(null, { status: 404 });
	}) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = real;
});

const operations = () => db.sqlite.prepare("SELECT kind, outcome FROM domain_operation WHERE domain_id = ?1 ORDER BY id").all(id);

test("a new domain asks only for its proof; none is never set, and this copy's Cloudflare is offered only when on", async () => {
	expect(await domainView(env, USER, id)).toMatchObject({ provider: "none", receiving: "unchecked", records: [{ purpose: "ownership" }] });
	expect(PROVIDER_BODY.safeParse({ provider: "none" }).success).toBe(false);
	expect([providersOn(env), carriersOn(env)]).toEqual([["relay", "resend"], ["smtp", "resend"]]);
	expect(providersOn({ ...ON, INBOX_COPY_ROUTING: "yes" })).toEqual(["relay", "resend", "mta"]);
	expect([providersOn({ ...ON, INBOX_COPY_ROUTING: "on" }), carriersOn({ INBOX_COPY_ROUTING: "on" })]).toEqual([["cloudflare", "relay", "resend", "mta"], ["cloudflare", "smtp", "resend"]]);
	expect(await setProvider(env, USER, id, { provider: "cloudflare" }, NOW)).toMatchObject({ error: "provider_off" });
	expect(operations()).toEqual([]);
});

test("a relay gets a new secret each time it is set, kept sealed, with its door and Cloudflare's MX in the view", async () => {
	const first = await setProvider(env, USER, id, { provider: "relay" }, NOW);
	const second = await setProvider(env, USER, id, { provider: "relay" }, NOW + 1);
	if (!("secret" in first) || !("secret" in second)) throw new Error("not set");
	expect(first.secret?.length).toBeGreaterThanOrEqual(32);
	expect(second.secret).not.toBe(first.secret);
	const sealed = db.sqlite.prepare("SELECT config_enc AS sealed FROM inbox_domain WHERE id = ?1").get(id) as { sealed: string };
	expect(sealed.sealed).not.toContain(second.secret ?? "");
	expect(await openProvider(env, id, sealed.sealed)).toEqual({ kind: "relay", secret: second.secret ?? "" });
	const view = await domainView(env, USER, id);
	expect(view).toMatchObject({ provider: "relay", receiving: "unchecked", sending: "off", endpoint: `https://mailvalet.test/api/inbound/relay/${id}` });
	expect(view?.records.filter((one) => one.type === "MX").map((one) => one.value)).toEqual(CLOUDFLARE_MX);
	expect(operations()).toEqual([{ kind: "provider", outcome: "relay" }, { kind: "provider", outcome: "relay" }]);
	expect(await setProvider(env, "u2", id, { provider: "relay" }, NOW)).toMatchObject({ error: "not_found" });
});

test("Resend: the domain, receiving only, and a webhook to this copy are made in the person's account; the webhook goes with the provider", async () => {
	expect(await setProvider(env, USER, id, { provider: "resend", key: "re_wrongkey_0123456789" }, NOW)).toMatchObject({ error: "provider_refused" });
	expect(await setProvider(env, USER, id, { provider: "resend", key: RESEND_TEST_KEY }, NOW)).toEqual({ secret: null });
	expect(resend.domains).toEqual([{ id: "rd1", name: NAME, capabilities: { receiving: "enabled", sending: "disabled" } }]);
	expect([...resend.hooks.values()]).toEqual([`https://mailvalet.test/api/inbound/resend/${id}`]);
	const view = await domainView(env, USER, id);
	expect(view?.records.map((one) => [one.type, one.name, one.purpose])).toEqual([
		["TXT", `_mailvalet.${NAME}`, "ownership"],
		["MX", NAME, "receiving"],
	]);
	expect(view?.records[1]?.value).toBe(RESEND_MX);
	expect(JSON.stringify(db.sqlite.prepare("SELECT * FROM inbox_domain").all())).not.toContain(RESEND_TEST_KEY);
	// Set again, the same Resend domain is found, not made twice.
	await setProvider(env, USER, id, { provider: "resend", key: RESEND_TEST_KEY }, NOW);
	expect(resend.domains.length).toBe(1);
	expect([...resend.hooks.keys()]).toEqual(["wh2"]);
	await setProvider(testEnv(db, { INBOX_COPY_ROUTING: "on" }), USER, id, { provider: "cloudflare" }, NOW);
	expect(resend.hooks.size).toBe(0);
	expect(await openProvider(env, id, (db.sqlite.prepare("SELECT config_enc FROM inbox_domain").get() as { config_enc: string | null }).config_enc)).toBeNull();
});

test("this copy's MTA is a provider only where INBOX_MX and GATE_HOOK_KEY are set, and its hosts are the MX", async () => {
	expect(await setProvider(env, USER, id, { provider: "mta" }, NOW)).toMatchObject({ error: "provider_off" });
	env = testEnv(db, ON);
	expect(await setProvider(env, USER, id, { provider: "mta" }, NOW)).toEqual({ secret: null });
	const view = await domainView(env, USER, id);
	expect(view?.records.filter((one) => one.type === "MX").map((one) => one.value)).toEqual(["mx1.mail.example.net", "mx2.mail.example.net"]);
});

test("Domain Connect names the DNS host and its panel for the registrable domain; Resend's own link comes first", async () => {
	expect(await connectOf(env, USER, id)).toEqual({ dnsHost: null, links: [] });
	dns.set("TXT _domainconnect.example.com", ['"api.dnshost.net/dc"']);
	expect(await connectOf(env, USER, id)).toEqual({ dnsHost: "DNS Host", links: [{ by: "domain_connect", purpose: "dns", url: "https://panel.dnshost.net/domains/example.com/dns" }] });
	settings.urlControlPanel = "http://panel.dnshost.net/%domain%";
	expect(await connectOf(env, USER, id)).toEqual({ dnsHost: "DNS Host", links: [] });
	await setProvider(env, USER, id, { provider: "resend", key: RESEND_TEST_KEY }, NOW);
	expect(await connectOf(env, USER, id)).toEqual({ dnsHost: "DNS Host", links: [{ by: "resend", purpose: "mail", url: CONNECT_URL }] });
	dns.set("TXT _domainconnect.example.com", ['"192.0.2.1/dc"']);
	expect((await connectOf(env, USER, id))?.links.map((one) => one.by)).toEqual(["resend"]);
	expect(await connectOf(env, "u2", id)).toBeNull();
});

test("a domain whose mail already goes elsewhere is told so, with a subdomain for agents when it is the apex; with no provider, any MX", async () => {
	dns.set("MX example.com", ["10 mx.mailhost.net."]);
	const apex = await addDomain(env, USER, "example.com", NOW);
	if (!("id" in apex)) throw new Error(apex.said);
	expect((await domainView(env, USER, apex.id, true))?.apexConflict).toEqual({ hosts: ["mx.mailhost.net"], suggest: "agents.example.com" });
	dns.set(`MX ${NAME}`, ["10 route1.mx.cloudflare.net."]);
	expect((await domainView(env, USER, id, true))?.apexConflict).toEqual({ hosts: ["route1.mx.cloudflare.net"], suggest: null });
	await setProvider(env, USER, id, { provider: "relay" }, NOW);
	dns.set(`MX ${NAME}`, ["10 mx.mailhost.net.", "20 route1.mx.cloudflare.net."]);
	expect((await domainView(env, USER, id, true))?.apexConflict).toEqual({ hosts: ["mx.mailhost.net"], suggest: null });
	dns.set(`MX ${NAME}`, ["10 route1.mx.cloudflare.net."]);
	expect((await domainView(env, USER, id, true))?.apexConflict).toBeNull();
	expect((await domainView(env, USER, apex.id))?.apexConflict).toBeNull();
});

test("Resend pagination: a domain beyond the first page is found and updated instead of created again", async () => {
	resend.pageSize = 2;
	resend.domains.push(
		{ id: "rd1", name: "first.example.net", capabilities: { receiving: "enabled", sending: "disabled" } },
		{ id: "rd2", name: "second.example.net", capabilities: { receiving: "enabled", sending: "disabled" } },
		{ id: "rd3", name: NAME, capabilities: { receiving: "disabled", sending: "disabled" } },
	);
	expect(await setProvider(env, USER, id, { provider: "resend", key: RESEND_TEST_KEY }, NOW)).toEqual({ secret: null });
	expect(resend.domains.length).toBe(3);
	expect(resend.domains[2]?.capabilities).toEqual({ receiving: "enabled", sending: "disabled" });
	expect(resend.seen).toContain("PATCH /domains/rd3");
});
