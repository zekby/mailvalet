// Own domains proven in DNS against a fake resolver and the fake JMAP server.
import { beforeEach, expect, test } from "bun:test";
import { RECORD, type RecordType } from "../core/dns.ts";
import { inboxesOf } from "../gate/inboxes.ts";
import { makeInbox } from "../gate/make.ts";
import { basicAuth, openSession } from "../jmap/client.ts";
import { saveMailbox } from "../mailboxes/store.ts";
import { addUser } from "../testing/d1.ts";
import { ORIGIN, PASSWORD } from "../testing/jmap.ts";
import { NOW, type Rig, rig, USER } from "../testing/mcp.ts";
import { checkDomain } from "./check.ts";
import { CLOUDFLARE_MX } from "./providers.ts";
import { setProvider } from "./setup.ts";
import { addDomain, domainView } from "./store.ts";

const DAY = 86_400;
const OWN = "agents.example.com";
const SHARED = "shared.example.net";
let r: Rig;
/** What the fake resolver answers: `TYPE name` to record data. A name it does not know does not exist. */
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

/** Adds the domain for `userId`, and puts its proof and Cloudflare's MX in DNS beside what is there. */
async function proven(userId: string, name = OWN, at = NOW): Promise<{ id: string; proof: string }> {
	const added = await addDomain(r.env, userId, name, at);
	if (!("id" in added)) throw new Error(added.said);
	const proof = (await domainView(r.env, userId, added.id))?.records.find((one) => one.type === "TXT")?.value ?? "";
	dns.set(`TXT _mailvalet.${name}`, [...(dns.get(`TXT _mailvalet.${name}`) ?? []), `"${proof}"`]);
	dns.set(`MX ${name}`, ["10 route1.mx.cloudflare.net.", "20 route2.mx.cloudflare.net."]);
	return { id: added.id, proof };
}

test("a domain is proven by its TXT record with no provider yet, and Cloudflare's MX makes it ready once it is on this copy's", async () => {
	const added = await addDomain(r.env, USER, "Agents.Example.com.", NOW);
	if (!("id" in added)) throw new Error(added.said);
	const view = await domainView(r.env, USER, added.id);
	expect(view).toMatchObject({ provider: "none", receiving: "unchecked" });
	expect(view?.records.map((one) => [one.type, one.name, one.purpose])).toEqual([["TXT", `_mailvalet.${OWN}`, "ownership"]]);
	expect((await checkDomain(r.env, USER, added.id, NOW))?.outcome).toBe("record_missing");
	dns.set(`TXT _mailvalet.${OWN}`, [`"${view?.records[0]?.value.slice(0, 20)}" "${view?.records[0]?.value.slice(20)}"`]);
	dns.set(`MX ${OWN}`, ["10 route1.mx.cloudflare.net."]);
	const checked = await checkDomain(r.env, USER, added.id, NOW + 60);
	expect(checked?.outcome).toBe("verified");
	// No provider: its MX is not asked, and receiving waits for the person's choice.
	expect(checked?.view).toMatchObject({ ownership: "verified", receiving: "unchecked", sending: "off", claimEndsAt: null });
	expect(checked?.view.checks.map((one) => one.outcome)).toEqual(["verified", "record_missing"]);
	const routing = { ...r.env, INBOX_COPY_ROUTING: "on" };
	expect(await setProvider(routing, USER, added.id, { provider: "cloudflare" }, NOW + 90)).toEqual({ secret: null });
	expect((await domainView(routing, USER, added.id))?.records.filter((one) => one.type === "MX").map((one) => one.value)).toEqual(CLOUDFLARE_MX);
	expect((await checkDomain(routing, USER, added.id, NOW + 120))?.view).toMatchObject({ ownership: "verified", receiving: "ready", sending: "ready" });
	dns.set(`MX ${OWN}`, ["10 mx.elsewhere.example.com."]);
	expect((await checkDomain(r.env, USER, added.id, NOW + 180))?.view).toMatchObject({ ownership: "verified", receiving: "failing", sending: "off" });
});

test("a second person takes a proven domain only once the first person's record is gone, freeing old addresses; a missing record lapses days after first seen missing", async () => {
	addUser(r.db, "u2");
	const session = await openSession(new URL(`${ORIGIN}/.well-known/jmap`), basicAuth("me@example.com", PASSWORD));
	const u2Box = await saveMailbox(r.env, { userId: "u2", address: "u2@example.com", name: "u2@example.com", username: "me@example.com", secret: PASSWORD }, { kind: "jmap", ...session, sessionUrl: `${ORIGIN}/jmap/session` }, NOW);
	if (!("id" in u2Box)) throw new Error("not saved");
	const first = await proven(USER);
	expect((await checkDomain(r.env, USER, first.id, NOW))?.outcome).toBe("verified");
	const oldInbox = await makeInbox(r.env, { id: USER }, `bot@${OWN}`, r.mailbox, { verified: true }, NOW);
	if (!("id" in oldInbox)) throw new Error(oldInbox.said);
	const second = await proven("u2");
	expect((await checkDomain(r.env, "u2", second.id, NOW))?.outcome).toBe("held_by_another");
	dns.set(`TXT _mailvalet.${OWN}`, [`"${second.proof}"`]);
	expect((await checkDomain(r.env, "u2", second.id, NOW))?.outcome).toBe("verified");
	expect((await domainView(r.env, USER, first.id))?.ownership).toBe("lapsed");
	expect(await inboxesOf(r.env, USER, NOW)).toEqual([]);
	expect(await makeInbox(r.env, { id: "u2" }, `bot@${OWN}`, u2Box.id, { verified: true }, NOW)).toHaveProperty("id");
	// A domain last verified weeks ago still gets three days from the first missing check, and recovers if the proof returns in time.
	dns.delete(`TXT _mailvalet.${OWN}`);
	expect((await checkDomain(r.env, "u2", second.id, NOW + 10 * DAY))?.outcome).toBe("record_missing");
	expect((await domainView(r.env, "u2", second.id))?.ownership).toBe("verified");
	dns.set(`TXT _mailvalet.${OWN}`, [`"${second.proof}"`]);
	expect((await checkDomain(r.env, "u2", second.id, NOW + 12 * DAY))?.outcome).toBe("still_verified");
	dns.delete(`TXT _mailvalet.${OWN}`);
	expect((await checkDomain(r.env, "u2", second.id, NOW + 14 * DAY))?.outcome).toBe("record_missing");
	expect((await domainView(r.env, "u2", second.id))?.ownership).toBe("verified");
	expect((await checkDomain(r.env, "u2", second.id, NOW + 17 * DAY))?.outcome).toBe("lapsed");
	// A pending claim that ended gets a new token.
	const third = await addDomain(r.env, USER, "late.example.com", NOW);
	if (!("id" in third)) throw new Error(third.said);
	const before = (await domainView(r.env, USER, third.id))?.records[0]?.value;
	expect((await checkDomain(r.env, USER, third.id, NOW + 4 * DAY))?.outcome).toBe("claim_renewed");
	expect((await domainView(r.env, USER, third.id))?.records[0]?.value).not.toBe(before);
});

test("names under a shared domain, bad names, a domain twice, past the limit and a stopped copy are refused", async () => {
	expect(await addDomain(r.env, USER, `x.${SHARED}`, NOW)).toMatchObject({ error: "shared" });
	expect(await addDomain(r.env, USER, "co.uk", NOW)).toMatchObject({ error: "bad_name" });
	expect(await addDomain(r.env, USER, "not a domain", NOW)).toMatchObject({ error: "bad_name" });
	expect(await addDomain({ ...r.env, INBOX_PROVISIONING: "off" }, USER, OWN, NOW)).toMatchObject({ error: "provisioning_off" });
	expect(await addDomain(r.env, USER, OWN, NOW)).toHaveProperty("id");
	expect(await addDomain(r.env, USER, OWN, NOW)).toMatchObject({ error: "yours" });
	for (let one = 1; one < 10; one += 1) expect(await addDomain(r.env, USER, `d${one}.example.com`, NOW)).toHaveProperty("id");
	expect(await addDomain(r.env, USER, "d10.example.com", NOW)).toMatchObject({ error: "too_many" });
});
