// The daily pass over proven domains against a stand-in resolver: a proof gone for three days lapses its domain and the person is
// told by mail with its name only; a domain checked lately is left for the next run; notices to one person are bounded.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { deleteAccount } from "../auth/account.ts";
import { DAY_SECONDS, type Env } from "../core/env.ts";
import { RECORD, type RecordType } from "../core/dns.ts";
import { sweep } from "../guards/sweep.ts";
import type { Mail } from "../mail/send.ts";
import { addUser, createD1, type Shim } from "../testing/d1.ts";
import { testEnv } from "../testing/mcp.ts";
import { RESEND_TEST_KEY, type ResendFake, resendFake } from "../testing/resend.ts";
import { setProvider } from "./setup.ts";
import { addDomain } from "./store.ts";
import { recheckDomains } from "./sweep.ts";

const NOW = 1_800_000_000;
let db: Shim;
let env: Env;
let dns: Map<string, string[]>;
let resend: ResendFake;
let sent: Mail[];
const send = async (mail: Mail): Promise<void> => {
	sent.push(mail);
};
const real = globalThis.fetch;

/** A proven domain of `userId`, last checked at `checkedAt`, whose proof went missing at `failedSince`. */
function proven(id: string, name: string, userId = "u1", checkedAt: number | null = null, failedSince: number | null = null): void {
	db.sqlite
		.prepare("INSERT INTO inbox_domain (id, user_id, name, ownership, receiving, provider, revision, verified_at, failed_since, checked_at, created_at) VALUES (?1, ?2, ?3, 'verified', 'ready', 'cloudflare', 'r', 0, ?4, ?5, 0)")
		.run(id, userId, name, failedSince, checkedAt);
	db.sqlite.prepare("INSERT INTO domain_claim (domain_id, token, expires_at) VALUES (?1, ?2, 0)").run(id, `token-${id}`);
}

beforeEach(() => {
	db = createD1();
	addUser(db, "u1");
	env = testEnv(db);
	dns = new Map();
	resend = resendFake();
	sent = [];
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

const row = (id: string) => db.sqlite.prepare("SELECT ownership, failed_since AS failedSince, checked_at AS checkedAt FROM inbox_domain WHERE id = ?1").get(id);

test("a proof missing for three days lapses the domain at the daily pass, and its person is told with its name only", async () => {
	proven("d1", "gone.example.com", "u1", null, NOW - 4 * DAY_SECONDS);
	proven("d2", "first.example.com");
	proven("d3", "kept.example.com");
	dns.set("TXT _mailvalet.kept.example.com", ['"mailvalet-verify=token-d3"']);
	dns.set("MX kept.example.com", ["10 route1.mx.cloudflare.net."]);
	expect(await recheckDomains(env, NOW, send)).toEqual({ checked: 3, lapsed: 1 });
	expect(row("d1")).toEqual({ ownership: "lapsed", failedSince: null, checkedAt: NOW });
	expect(row("d2")).toEqual({ ownership: "verified", failedSince: NOW, checkedAt: NOW });
	expect(row("d3")).toEqual({ ownership: "verified", failedSince: null, checkedAt: NOW });
	expect(sent.map((mail) => mail.to)).toEqual(["u1@example.com"]);
	expect(sent[0]?.text).toContain("gone.example.com");
	expect(sent[0]?.text).toContain("https://mailvalet.test/panel/domains/d1");
	expect(db.sqlite.prepare("SELECT domain_id AS id, outcome FROM domain_operation ORDER BY domain_id").all()).toEqual([
		{ id: "d1", outcome: "lapsed" },
		{ id: "d2", outcome: "record_missing" },
		{ id: "d3", outcome: "still_verified" },
	]);
});

test("a domain checked within half a day, or not proven, is left for the next run", async () => {
	proven("d1", "recent.example.com", "u1", NOW - 60);
	proven("d2", "older.example.com", "u1", NOW - DAY_SECONDS);
	db.sqlite.prepare("INSERT INTO inbox_domain (id, user_id, name, provider, revision, created_at) VALUES ('d3', 'u1', 'pending.example.com', 'cloudflare', 'r', 0)").run();
	db.sqlite.prepare("INSERT INTO domain_claim (domain_id, token, expires_at) VALUES ('d3', 't', 0)").run();
	expect(await recheckDomains(env, NOW, send)).toEqual({ checked: 1, lapsed: 0 });
	expect(row("d1")).toMatchObject({ checkedAt: NOW - 60 });
	expect(row("d2")).toMatchObject({ checkedAt: NOW });
});

test("one person is told of at most three lapsed domains an hour, and a pass with no mail set up still lapses them", async () => {
	for (let one = 1; one <= 5; one += 1) proven(`d${one}`, `gone${one}.example.com`, "u1", null, NOW - 4 * DAY_SECONDS);
	expect(await recheckDomains(env, NOW, send)).toEqual({ checked: 5, lapsed: 5 });
	expect(sent.length).toBe(3);
	proven("d6", "gone6.example.com", "u1", null, NOW - 4 * DAY_SECONDS);
	expect(await recheckDomains(env, NOW + DAY_SECONDS, null)).toEqual({ checked: 1, lapsed: 1 });
	expect(sent.length).toBe(3);
});

test("sweeping an expired pending domain and deleting an account both drop their Resend webhooks", async () => {
	const expired = await addDomain(env, "u1", "expired.example.com", NOW);
	if (!("id" in expired)) throw new Error(expired.said);
	await setProvider(env, "u1", expired.id, { provider: "resend", key: RESEND_TEST_KEY }, NOW);
	expect(resend.hooks.size).toBe(1);
	await sweep(env.DB, NOW + 40 * DAY_SECONDS, env);
	expect(resend.hooks.size).toBe(0);

	const owned = await addDomain(env, "u1", "owned.example.com", NOW);
	if (!("id" in owned)) throw new Error(owned.said);
	await setProvider(env, "u1", owned.id, { provider: "resend", key: RESEND_TEST_KEY }, NOW);
	expect(resend.hooks.size).toBe(1);
	await deleteAccount(env, "u1", "u1@example.com");
	expect(resend.hooks.size).toBe(0);
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM inbox_domain").get()).toEqual({ n: 0 });
});
