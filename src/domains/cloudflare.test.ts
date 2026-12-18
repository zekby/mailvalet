// "Set up with Cloudflare" for the relay, against a stand-in of the Cloudflare API whose zone the DNS check reads: a Worker of the
// domain's own, off workers.dev, Email Routing and the catch-all, the proof, then verified; and each refusal before anything is
// written. The token goes to the API only and is kept nowhere.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { DAY_SECONDS, type Env } from "../core/env.ts";
import { CF_ACCOUNT, CF_TOKEN, type CloudflareFake, cloudflareFake } from "../testing/cloudflare.ts";
import { addUser, createD1, type Shim } from "../testing/d1.ts";
import { testEnv } from "../testing/mcp.ts";
import { relayScript } from "./cloudflare-relay.ts";
import { CLOUDFLARE_BODY, type CloudflareSet, setUpCloudflare } from "./cloudflare-setup.ts";
import { openProvider } from "./config.ts";
import { addDomain, relayEndpoint } from "./store.ts";

const NOW = 1_800_000_000;
const USER = "u1";
const ZONE = "1".repeat(32);
const OTHER_ZONE = "2".repeat(32);
let db: Shim;
let env: Env;
let cf: CloudflareFake;
const real = globalThis.fetch;

beforeEach(() => {
	db = createD1();
	addUser(db, USER);
	env = testEnv(db);
	cf = cloudflareFake();
	cf.zones.push({ id: ZONE, name: "example.com" }, { id: OTHER_ZONE, name: "example.org" });
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		return (await cf.handle(request)) ?? cf.dohOf(new URL(request.url)) ?? new Response(null, { status: 404 });
	}) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = real;
});

async function added(name: string): Promise<string> {
	const one = await addDomain(env, USER, name, NOW);
	if (!("id" in one)) throw new Error(one.said);
	return one.id;
}

const setUp = (id: string, setup: "relay" | "records", replaceCatchAll = false, token = CF_TOKEN): Promise<CloudflareSet> =>
	setUpCloudflare(env, USER, id, CLOUDFLARE_BODY.parse({ token, setup, replaceCatchAll }), NOW);
const operations = (id: string) => db.sqlite.prepare("SELECT kind, outcome FROM domain_operation WHERE domain_id = ?1 ORDER BY id").all(id);
const saidOf = (set: CloudflareSet): string => ("said" in set ? set.said : "");
const provider = (id: string) => db.sqlite.prepare("SELECT provider, config_enc AS sealed FROM inbox_domain WHERE id = ?1").get(id) as { provider: string; sealed: string | null };

/** Every row of every table, to look for the token in. */
function everything(): string {
	const tables = db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
	return JSON.stringify(tables.map((table) => db.sqlite.prepare(`SELECT * FROM "${table.name}"`).all()));
}

async function secretOf(id: string): Promise<string> {
	const config = await openProvider(env, id, provider(id).sealed);
	if (config?.kind !== "relay") throw new Error("no relay");
	return config.secret;
}

test("relay: the domain's own Worker with a new secret, off workers.dev, Email Routing, the catch-all and the proof; then verified", async () => {
	const id = await added("example.com");
	const done = await setUp(id, "relay");
	if ("error" in done) throw new Error(done.said);
	const script = "mailvalet-relay-example-com";
	expect(done).toMatchObject({ outcome: "verified", script, wrote: 1, literalRules: 0, tokens: `https://dash.cloudflare.com/${CF_ACCOUNT}/api-tokens` });
	expect(done.view).toMatchObject({ provider: "relay", ownership: "verified", receiving: "ready" });
	const uploaded = cf.scripts.get(script);
	expect(uploaded?.workersDev).toBe(false);
	expect(uploaded?.module).toContain("mailvalet-relay-v1");
	expect(uploaded?.metadata.bindings).toEqual([
		{ type: "plain_text", name: "MAILVALET_INBOUND", text: relayEndpoint(env, id) },
		{ type: "secret_text", name: "RELAY_SECRET", text: await secretOf(id) },
	]);
	expect(cf.routing.has(ZONE)).toBe(true);
	expect(cf.catchAll.get(ZONE)?.actions).toEqual([{ type: "worker", value: [script] }]);
	expect(cf.records.find((one) => one.name === "_mailvalet.example.com")).toMatchObject({ type: "TXT", comment: "Mailvalet" });
	expect(operations(id)).toEqual([
		{ kind: "provider", outcome: "relay" },
		{ kind: "cloudflare", outcome: "relay" },
		{ kind: "check", outcome: "verified" },
	]);
	expect(everything()).not.toContain(CF_TOKEN);
	expect(new Set(cf.seen)).toEqual(new Set([`Bearer ${CF_TOKEN}`]));

	cf.writes = [];
	const again = await setUp(id, "relay");
	expect(again).toMatchObject({ outcome: "still_verified", wrote: 0 });
	expect(cf.writes).toEqual([`PUT /accounts/${CF_ACCOUNT}/workers/scripts/${script}`, `POST /accounts/${CF_ACCOUNT}/workers/scripts/${script}/subdomain`]);
	expect(cf.scripts.get(script)?.metadata.bindings[1]?.text).toBe(await secretOf(id));
});

test("two domains of one account get a Worker each, so neither takes the other's door", async () => {
	const first = await added("example.com");
	const second = await added("example.org");
	expect(await setUp(first, "relay")).toMatchObject({ script: "mailvalet-relay-example-com" });
	expect(await setUp(second, "relay")).toMatchObject({ script: "mailvalet-relay-example-org" });
	expect(cf.scripts.get("mailvalet-relay-example-com")?.metadata.bindings[0]?.text).toBe(relayEndpoint(env, first));
	expect(cf.scripts.get("mailvalet-relay-example-org")?.metadata.bindings[0]?.text).toBe(relayEndpoint(env, second));
});

test("a Worker's name is the domain's, cut to 63 characters with a hash of the whole name when longer", async () => {
	expect(await relayScript("example.com")).toBe("mailvalet-relay-example-com");
	const long = `${"a".repeat(40)}.${"b".repeat(20)}.example.com`;
	const named = await relayScript(long);
	expect(named.length).toBeLessThanOrEqual(63);
	expect(named).toMatch(/^mailvalet-relay-a+-[0-9a-f]{8}$/);
	expect(await relayScript(long)).toBe(named);
	expect(await relayScript(`${"a".repeat(40)}.${"c".repeat(20)}.example.com`)).not.toBe(named);
});

test("mail that goes elsewhere stops the relay before anything is written", async () => {
	const id = await added("example.com");
	cf.records.push({ id: "m".repeat(32), type: "MX", name: "example.com", content: "aspmx.l.google.com", priority: 1 });
	const done = await setUp(id, "relay");
	expect(done).toMatchObject({ error: "mx_conflict" });
	expect(saidOf(done)).toContain("agents.example.com");
	expect(cf.writes).toEqual([]);
	expect(provider(id).provider).toBe("none");
	expect(operations(id)).toEqual([{ kind: "cloudflare", outcome: "mx_conflict" }]);
});

test("a catch-all in use is replaced only once the person agrees, and rules of single addresses are counted", async () => {
	const id = await added("example.com");
	cf.routing.add(ZONE);
	cf.catchAll.set(ZONE, { enabled: true, actions: [{ type: "forward", value: ["me@elsewhere.example"] }] });
	cf.literal = 2;
	const asked = await setUp(id, "relay");
	expect(asked).toMatchObject({ error: "catch_all_in_use" });
	expect(cf.writes).toEqual([]);
	const done = await setUp(id, "relay", true);
	expect(done).toMatchObject({ outcome: "verified", literalRules: 2 });
	expect(cf.catchAll.get(ZONE)?.actions).toEqual([{ type: "worker", value: ["mailvalet-relay-example-com"] }]);
	expect(cf.writes.some((one) => one.endsWith("/email/routing/dns"))).toBe(false);
});

test("a subdomain takes no relay: the catch-all is the zone's", async () => {
	const id = await added("agents.example.com");
	expect(await setUp(id, "relay")).toMatchObject({ error: "not_apex" });
	expect(cf.writes).toEqual([]);
	expect(provider(id).provider).toBe("none");
});

test("a token refused, a permission missing, or no zone for the name stops the setup with what to do", async () => {
	const id = await added("example.com");
	expect(await setUp(id, "relay", false, "x".repeat(40))).toMatchObject({ error: "token_refused" });
	cf.lacking.add("workers");
	const missing = await setUp(id, "relay");
	expect(missing).toMatchObject({ error: "missing_permission" });
	expect(saidOf(missing)).toContain("Workers Scripts Edit");
	cf.lacking.clear();
	cf.lacking.add("zone");
	expect(await setUp(id, "relay")).toMatchObject({ error: "missing_permission", said: expect.stringContaining("Zone Read") });
	cf.lacking.clear();
	const elsewhere = await added("example.net");
	expect(await setUp(elsewhere, "relay")).toMatchObject({ error: "zone_not_found" });
	expect(await setUpCloudflare(env, USER, "nope", CLOUDFLARE_BODY.parse({ token: CF_TOKEN, setup: "relay" }), NOW)).toMatchObject({ error: "not_found" });
	expect(cf.writes).toEqual([]);
	expect(everything()).not.toContain("x".repeat(40));
	expect(CLOUDFLARE_BODY.safeParse({ token: "short", setup: "relay" }).success).toBe(false);
});

test("relay renews an expired pending claim before writing its proof", async () => {
	const id = await added("example.com");
	const done = await setUpCloudflare(env, USER, id, CLOUDFLARE_BODY.parse({ token: CF_TOKEN, setup: "relay" }), NOW + 4 * DAY_SECONDS);
	expect(done).toMatchObject({ outcome: "verified", view: { ownership: "verified", receiving: "ready" } });
});

test("failing subdomain disable keeps the stored and live relay secrets matched", async () => {
	const id = await added("example.com");
	const base = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = new Request(input, init);
		if (req.method === "POST" && req.url.endsWith("/subdomain")) {
			return Response.json({ success: false, errors: [{ code: 500, message: "boom" }], messages: [], result: null }, { status: 500 });
		}
		return base(req);
	}) as typeof fetch;
	expect(await setUp(id, "relay")).toHaveProperty("error");
	const first = await secretOf(id);
	expect(cf.scripts.get("mailvalet-relay-example-com")?.metadata.bindings[1]?.text).toBe(first);
	expect(await setUp(id, "relay")).toHaveProperty("error");
	expect(await secretOf(id)).toBe(first);
	expect(cf.scripts.get("mailvalet-relay-example-com")?.metadata.bindings[1]?.text).toBe(first);
});
