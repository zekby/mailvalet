// Shared-domain limits, retired addresses, and the lifecycle of an inbox on an own domain against a fake resolver and the fake JMAP server.
import { beforeEach, expect, test } from "bun:test";
import { RECORD, type RecordType } from "../core/dns.ts";
import { changeInbox, inboxesOf, removeInbox } from "../gate/inboxes.ts";
import { makeInbox } from "../gate/make.ts";
import { basicAuth, openSession } from "../jmap/client.ts";
import { removeMailbox, saveMailbox } from "../mailboxes/store.ts";
import { ORIGIN, PASSWORD } from "../testing/jmap.ts";
import { NOW, type Rig, rig, USER } from "../testing/mcp.ts";
import { checkDomain } from "./check.ts";
import { addDomain, domainView, removeDomain } from "./store.ts";

const OWN = "agents.example.com";
const SHARED = "shared.example.net";
let r: Rig;
let dns: Map<string, string[]>;

beforeEach(async () => {
	r = await rig(null, {}, { INBOX_DOMAINS: SHARED });
	dns = new Map();
	const jmap = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.host !== "cloudflare-dns.com") return jmap(input, init);
		const type = url.searchParams.get("type") as RecordType;
		const data = dns.get(`${type} ${url.searchParams.get("name")}`);
		return Response.json({ Status: data ? 0 : 3, Answer: (data ?? []).map((one) => ({ type: RECORD[type], data: one })) });
	}) as typeof fetch;
});

async function proven(userId: string, name = OWN, at = NOW): Promise<string> {
	const added = await addDomain(r.env, userId, name, "cloudflare", at);
	if (!("id" in added)) throw new Error(added.said);
	const proof = (await domainView(r.db, userId, added.id))?.records.find((one) => one.type === "TXT")?.value ?? "";
	dns.set(`TXT _mailvalet.${name}`, [`"${proof}"`]);
	dns.set(`MX ${name}`, ["10 route1.mx.cloudflare.net."]);
	return added.id;
}

test("shared domains: kept names refused, five inboxes a person, and an address retired for good by every way it goes", async () => {
	const make = (local: string) => makeInbox(r.env, { id: USER }, `${local}@${SHARED}`, r.mailbox, { verified: true }, NOW);
	expect(await make("postmaster")).toMatchObject({ error: "reserved" });
	const made: string[] = [];
	for (const local of ["a1", "a2", "a3", "a4", "a5"]) {
		const one = await make(local);
		if (!("id" in one)) throw new Error(one.said);
		made.push(one.id);
	}
	expect(await make("a6")).toMatchObject({ error: "too_many" });
	expect((await inboxesOf(r.env, USER, NOW))[0]?.hold).toEqual({ kind: "shared", sends: false, paused: false });
	// An inbox on a domain the copy no longer shares holds nothing.
	expect((await inboxesOf({ ...r.env, INBOX_DOMAINS: "" }, USER, NOW))[0]?.hold).toBeNull();
	await removeInbox(r.db, USER, made[0] as string);
	expect(await make("a1")).toMatchObject({ error: "retired" });
	// Removing the landing mailbox removes its inboxes: each address is retired too.
	await removeMailbox(r.db, USER, r.mailbox);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM inbox_reservation").get()).toEqual({ n: 5 });
	expect(await make("a2")).toMatchObject({ error: "retired" });
});

test("an inbox on an own domain needs it proven; it pauses, moves to another mailbox, and goes with its domain", async () => {
	expect(await makeInbox(r.env, { id: USER }, `bot@${OWN}`, r.mailbox, { verified: true }, NOW)).toMatchObject({ error: "not_your_domain" });
	const domainId = await proven(USER);
	await checkDomain(r.env, USER, domainId, NOW);
	const made = await makeInbox(r.env, { id: USER }, `bot@${OWN}`, r.mailbox, { verified: true }, NOW);
	if (!("id" in made)) throw new Error(made.said);
	expect(await makeInbox({ ...r.env, INBOX_PROVISIONING: "off" }, { id: USER }, `two@${OWN}`, r.mailbox, { verified: true }, NOW)).toMatchObject({ error: "provisioning_off" });
	expect(await changeInbox(r.env, USER, made.id, { paused: true }, NOW)).toBe("changed");
	expect((await inboxesOf({ ...r.env, MAIL_OUT: {} as SendEmail }, USER, NOW))[0]?.hold).toEqual({ kind: "own", sends: false, paused: true });
	expect(await changeInbox(r.env, USER, made.id, { landing: "nope" }, NOW)).toBe("no_landing");
	const session = await openSession(new URL(`${ORIGIN}/.well-known/jmap`), basicAuth("me@example.com", PASSWORD));
	const other = await saveMailbox(r.env, { userId: USER, address: "two@example.com", name: "two@example.com", username: "me@example.com", secret: PASSWORD }, { kind: "jmap", ...session, sessionUrl: `${ORIGIN}/jmap/session` }, NOW);
	if (!("id" in other)) throw new Error("not saved");
	r.db.sqlite.prepare("INSERT INTO watch (mailbox_id, folder_id, cursor) VALUES (?1, 'f', 'c')").run(made.id);
	expect(await changeInbox(r.env, USER, made.id, { landing: other.id, paused: false }, NOW)).toBe("changed");
	expect((await inboxesOf(r.env, USER, NOW))[0]).toMatchObject({ landing: { id: other.id }, hold: { paused: false } });
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM watch").get()).toEqual({ n: 0 });
	expect(await removeDomain(r.db, USER, domainId)).toBe(true);
	expect(await inboxesOf(r.env, USER, NOW)).toEqual([]);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM inbox_reservation").get()).toEqual({ n: 0 });
});
