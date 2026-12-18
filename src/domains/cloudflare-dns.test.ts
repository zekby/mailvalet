// Writing a domain's records in the person's own Cloudflare zone, for a subdomain on Resend: the proof and Resend's MX added beside
// a record that is not Mailvalet's, the same setup again writing nothing, Mailvalet's own record changed, another MX refused before
// anything is written, a CNAME never proxied, and the permissions the token link fills in.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { DAY_SECONDS, type Env } from "../core/env.ts";
import { CF_TOKEN, type CloudflareFake, cloudflareFake, type FakeRecord } from "../testing/cloudflare.ts";
import { addUser, createD1 } from "../testing/d1.ts";
import { testEnv } from "../testing/mcp.ts";
import { RESEND_MX, RESEND_TEST_KEY, type ResendFake, resendFake } from "../testing/resend.ts";
import { cloudflareWith } from "./cloudflare-api.ts";
import { MARK, planAt, writeRecords, type ZoneRecord } from "./cloudflare-dns.ts";
import { CLOUDFLARE_BODY, type CloudflareSet, setUpCloudflare } from "./cloudflare-setup.ts";
import { PERMISSIONS, tokenTemplate } from "./cloudflare-token.ts";
import type { DnsRecord } from "./config.ts";
import { setSending } from "./sending.ts";
import { setProvider } from "./setup.ts";
import { addDomain } from "./store.ts";

const NOW = 1_800_000_000;
const USER = "u1";
const NAME = "agents.example.com";
const ZONE = "1".repeat(32);
let env: Env;
let cf: CloudflareFake;
let resend: ResendFake;
let id: string;
const real = globalThis.fetch;

beforeEach(async () => {
	const db = createD1();
	addUser(db, USER);
	env = testEnv(db);
	cf = cloudflareFake();
	cf.zones.push({ id: ZONE, name: "example.com" });
	resend = resendFake();
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		return (await cf.handle(request)) ?? (await resend.handle(request)) ?? cf.dohOf(new URL(request.url)) ?? new Response(null, { status: 404 });
	}) as typeof fetch;
	const added = await addDomain(env, USER, NAME, NOW);
	id = "id" in added ? added.id : "";
	expect(await setProvider(env, USER, id, { provider: "resend", key: RESEND_TEST_KEY }, NOW)).toEqual({ secret: null });
});

afterEach(() => {
	globalThis.fetch = real;
});

const setUp = (): Promise<CloudflareSet> => setUpCloudflare(env, USER, id, CLOUDFLARE_BODY.parse({ token: CF_TOKEN, setup: "records" }), NOW);
const want = (type: DnsRecord["type"], name: string, value: string, priority: number | null = null): DnsRecord => ({ type, name, value, priority, purpose: "sending" });
const held = (key: string, type: string, name: string, content: string, priority?: number, comment: string | null = null): ZoneRecord => ({ id: key.repeat(32), type, name, content, priority, comment });

test("records: the proof and Resend's MX added beside a TXT that is not Mailvalet's, then verified and ready; again, nothing written", async () => {
	const other: FakeRecord = { id: "o".repeat(32), type: "TXT", name: `_mailvalet.${NAME}`, content: '"other-verify=1"', comment: null };
	cf.records.push(other);
	const done = await setUp();
	expect(done).toMatchObject({ outcome: "verified", script: null, wrote: 2, view: { provider: "resend", ownership: "verified", receiving: "ready" } });
	expect(cf.records).toContainEqual(other);
	expect(cf.records.find((one) => one.type === "MX" && one.name === NAME)).toMatchObject({ content: RESEND_MX, priority: 10, comment: MARK });
	cf.writes = [];
	expect(await setUp()).toMatchObject({ outcome: "still_verified", wrote: 0 });
	expect(cf.writes).toEqual([]);
});

test("Mailvalet's own record with an old value is changed; another MX at the name stops it before anything is written", async () => {
	const ours = "p".repeat(32);
	cf.records.push({ id: ours, type: "TXT", name: `_mailvalet.${NAME}`, content: '"mailvalet-verify=old"', comment: MARK });
	cf.records.push({ id: "q".repeat(32), type: "MX", name: NAME, content: "mx.mailhost.net", priority: 5, comment: null });
	expect(await setUp()).toMatchObject({ error: "mx_conflict" });
	expect(cf.writes).toEqual([]);
	cf.records = cf.records.filter((one) => one.type !== "MX");
	expect(await setUp()).toMatchObject({ wrote: 2, outcome: "verified" });
	expect(cf.writes).toEqual([`PATCH /zones/${ZONE}/dns_records/${ours}`, `POST /zones/${ZONE}/dns_records`]);
});

test("a plan keeps what holds, adds beside records not Mailvalet's, and never a second SPF or a CNAME at a taken name", () => {
	const spf = want("TXT", "send.example.com", "v=spf1 include:amazonses.com ~all");
	expect(planAt([spf], [held("a", "TXT", "send.example.com", '"v=spf1 include:amazonses.com ~all"')])).toEqual({ writes: [], clashes: [] });
	expect(planAt([spf], [held("a", "TXT", "send.example.com", '"v=spf1 include:_spf.google.com ~all"')])).toEqual({ writes: [], clashes: [spf] });
	expect(planAt([spf], [held("a", "TXT", "send.example.com", '"google-site-verification=1"')])).toEqual({ writes: [{ add: spf }], clashes: [] });
	const cname = want("CNAME", "x.example.com", "target.example.net");
	expect(planAt([cname], [held("a", "CNAME", "x.example.com", "elsewhere.example.net")])).toEqual({ writes: [], clashes: [cname] });
	const mx = [want("MX", "example.com", "mx1.example.net", 1), want("MX", "example.com", "mx2.example.net", 2)];
	expect(planAt(mx, [held("a", "MX", "example.com", "mx1.example.net.", 1)])).toEqual({ writes: [{ add: mx[1] as DnsRecord }], clashes: [] });
});

test("a plan checks conflicting records even when desired records match or update ours", () => {
	const mx = want("MX", "example.com", "mx1.example.net", 1);
	const other = held("b", "MX", "example.com", "other.example.net.", 5);
	expect(planAt([mx], [held("a", "MX", "example.com", "mx1.example.net.", 1), other])).toEqual({ writes: [], clashes: [mx] });
	expect(planAt([mx], [held("a", "MX", "example.com", "old.example.net.", 1, MARK), other])).toEqual({ writes: [], clashes: [mx] });
	const spf = want("TXT", "send.example.com", "v=spf1 include:amazonses.com ~all");
	expect(planAt([spf], [held("a", "TXT", "send.example.com", '"v=spf1 include:amazonses.com ~all"'), held("b", "TXT", "send.example.com", '"v=spf1 include:_spf.google.com ~all"')])).toEqual({ writes: [], clashes: [spf] });
});

test("records renews an expired pending claim before writing its proof", async () => {
	const done = await setUpCloudflare(env, USER, id, CLOUDFLARE_BODY.parse({ token: CF_TOKEN, setup: "records" }), NOW + 4 * DAY_SECONDS);
	expect(done).toMatchObject({ outcome: "verified", view: { ownership: "verified" } });
});

test("records keeps Resend sending MX while skipping Email Routing receiving MX", async () => {
	const added = await addDomain(env, USER, "example.com", NOW);
	if (!("id" in added)) throw new Error(added.said);
	expect(await setProvider(env, USER, added.id, { provider: "relay" }, NOW)).toHaveProperty("secret");
	expect(await setSending(env, USER, added.id, { kind: "resend", key: RESEND_TEST_KEY }, NOW)).toMatchObject({ ready: true });
	const done = await setUpCloudflare(env, USER, added.id, CLOUDFLARE_BODY.parse({ token: CF_TOKEN, setup: "records" }), NOW);
	expect(done).toMatchObject({ outcome: "verified" });
	expect(cf.records.find((one) => one.type === "MX" && one.name === "send.example.com")).toMatchObject({ content: "feedback-smtp.us-east-1.amazonses.com", priority: 10 });
	expect(cf.records.some((one) => one.type === "MX" && one.name === "example.com")).toBe(false);
});

test("a CNAME is written DNS only, and a long TXT value as strings of 255", async () => {
	const long = `p=${"A".repeat(400)}`;
	await writeRecords(cloudflareWith(CF_TOKEN), ZONE, [{ add: want("CNAME", "x.example.com", "target.example.net") }, { add: want("TXT", "resend._domainkey.example.com", long) }]);
	expect(cf.records[0]).toMatchObject({ type: "CNAME", proxied: false, comment: MARK });
	expect(cf.records[1]?.content).toBe(`"${long.slice(0, 255)}" "${long.slice(255)}"`);
});

test("the token link fills in each permission by its group id: five for the relay, two for records", () => {
	const relay = new URL(tokenTemplate("relay", "example.com"));
	expect(`${relay.origin}${relay.pathname}`).toBe("https://dash.cloudflare.com/");
	expect(relay.searchParams.get("to")).toBe("/:account/api-tokens");
	expect(relay.searchParams.get("name")).toBe("Mailvalet example.com");
	expect(JSON.parse(relay.searchParams.get("permissionGroupKeys") ?? "[]")).toEqual(Object.values(PERMISSIONS).map((one) => ({ key: one.id, type: one.type })));
	const records = JSON.parse(new URL(tokenTemplate("records", "example.com")).searchParams.get("permissionGroupKeys") ?? "[]");
	expect(records).toEqual([
		{ key: PERMISSIONS.zone.id, type: "read" },
		{ key: PERMISSIONS.dns.id, type: "edit" },
	]);
});
