// A domain check against stand-ins of DNS and Resend: Resend asked to verify a domain it has not, a Resend carrier turned ready
// once Resend sends, one question for a provider and a carrier on the same Resend domain, and a check that holds when Resend fails.
import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Env } from "../core/env.ts";
import { RECORD, type RecordType } from "../core/dns.ts";
import { addUser, createD1, type Shim } from "../testing/d1.ts";
import { testEnv } from "../testing/mcp.ts";
import { RESEND_MX, RESEND_TEST_KEY, type ResendFake, resendFake } from "../testing/resend.ts";
import { checkDomain } from "./check.ts";
import { openProvider, sealCarrier } from "./config.ts";
import { CLOUDFLARE_MX } from "./providers.ts";
import { setSending } from "./sending.ts";
import { setProvider } from "./setup.ts";
import { addDomain, domainView } from "./store.ts";

const NOW = 1_800_000_000;
const USER = "u1";
const NAME = "agents.example.com";
const VERIFY = "POST /domains/rd1/verify";
let db: Shim;
let env: Env;
let id: string;
let resend: ResendFake;
/** What the stand-in resolver answers: `TYPE name` to record data. */
let dns: Map<string, string[]>;
const real = globalThis.fetch;

beforeEach(async () => {
	db = createD1();
	addUser(db, USER);
	env = testEnv(db);
	const added = await addDomain(env, USER, NAME, NOW);
	if (!("id" in added)) throw new Error(added.said);
	id = added.id;
	const proof = (await domainView(env, USER, id))?.records.find((one) => one.purpose === "ownership")?.value ?? "";
	dns = new Map([[`TXT _mailvalet.${NAME}`, [`"${proof}"`]]]);
	resend = resendFake();
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		if (url.host !== "cloudflare-dns.com") return resend.handle(request) ?? new Response(null, { status: 404 });
		const type = url.searchParams.get("type") as RecordType;
		const data = dns.get(`${type} ${url.searchParams.get("name")}`);
		return Response.json({ Status: data ? 0 : 3, Answer: (data ?? []).map((one) => ({ type: RECORD[type], data: one })) });
	}) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = real;
});

const asked = (call: string): number => resend.seen.filter((one) => one === call).length;
const sending = (): string => (db.sqlite.prepare("SELECT sending FROM inbox_domain WHERE id = ?1").get(id) as { sending: string }).sending;

/** The domain gets its mail through a relay and sends through Resend, which has not verified it yet. */
async function relayWithResend(): Promise<void> {
	db.sqlite.prepare("UPDATE inbox_domain SET provider = 'relay' WHERE id = ?1").run(id);
	dns.set(`MX ${NAME}`, CLOUDFLARE_MX.map((host, index) => `${index + 1} ${host}.`));
	resend.verified = false;
	expect(await setSending(env, USER, id, { kind: "resend", key: RESEND_TEST_KEY }, NOW)).toEqual({ ready: false });
}

test("a check asks Resend to verify a domain it has not verified, and turns a Resend carrier ready once Resend sends", async () => {
	await relayWithResend();
	expect((await checkDomain(env, USER, id, NOW))?.view).toMatchObject({ ownership: "verified", receiving: "ready", sending: "off" });
	expect(asked(VERIFY)).toBe(1);
	resend.verified = true;
	expect((await checkDomain(env, USER, id, NOW + 60))?.view).toMatchObject({ sending: "ready" });
	// Verified: nothing more to ask for.
	expect(asked(VERIFY)).toBe(1);
	db.sqlite.prepare("UPDATE inbox_domain SET sending = 'suspended' WHERE id = ?1").run(id);
	await checkDomain(env, USER, id, NOW + 120);
	expect(sending()).toBe("suspended");
});

test("a provider and a carrier on the same Resend domain ask Resend once, and keep the records it asks for now", async () => {
	const storedPurposes = async () => {
		const sealed = (db.sqlite.prepare("SELECT config_enc AS sealed FROM inbox_domain WHERE id = ?1").get(id) as { sealed: string }).sealed;
		const config = await openProvider(env, id, sealed);
		return config?.kind === "resend" ? config.records.map((one) => one.purpose) : null;
	};
	await setProvider(env, USER, id, { provider: "resend", key: RESEND_TEST_KEY }, NOW);
	expect(await setSending(env, USER, id, { kind: "resend" }, NOW)).toEqual({ ready: true });
	expect(await storedPurposes()).toEqual(["receiving"]);
	const purposes = async () => (await domainView(env, USER, id))?.records.map((one) => one.purpose);
	expect(await purposes()).toEqual(["ownership", "receiving", "sending", "sending", "sending"]);
	dns.set(`MX ${NAME}`, [`10 ${RESEND_MX}.`]);
	resend.receives = false;
	resend.seen = [];
	expect((await checkDomain(env, USER, id, NOW))?.view).toMatchObject({ receiving: "ready", sending: "ready" });
	expect([asked("GET /domains/rd1"), asked(VERIFY)]).toEqual([1, 1]);
	expect(await storedPurposes()).toEqual(["receiving", "sending", "sending", "sending"]);
	expect(await purposes()).toEqual(["ownership", "receiving", "sending", "sending", "sending"]);
});

test("Resend failing leaves the check as DNS found it", async () => {
	await relayWithResend();
	resend.verified = true;
	resend.down = true;
	const checked = await checkDomain(env, USER, id, NOW);
	expect(checked?.outcome).toBe("verified");
	expect(checked?.view).toMatchObject({ ownership: "verified", receiving: "ready", sending: "off" });
	expect(asked(VERIFY)).toBe(0);
});

test("a concurrent carrier change during a check is not marked ready by the old Resend answer", async () => {
	await relayWithResend();
	resend.verified = true;
	const replacement = await sealCarrier(env, id, { kind: "resend", key: RESEND_TEST_KEY, domainId: "rd2", records: [] });
	const wrapped = globalThis.fetch;
	let swapped = false;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		const response = await wrapped(request);
		if (!swapped && request.method === "GET" && url.pathname === "/domains/rd1") {
			swapped = true;
			db.sqlite.prepare("UPDATE inbox_domain SET carrier_enc = ?2, sending = 'off' WHERE id = ?1").run(id, replacement);
		}
		return response;
	}) as typeof fetch;
	await checkDomain(env, USER, id, NOW);
	expect(swapped).toBe(true);
	expect(sending()).toBe("off");
	expect((db.sqlite.prepare("SELECT carrier_enc AS sealed FROM inbox_domain WHERE id = ?1").get(id) as { sealed: string }).sealed).toBe(replacement);
});
