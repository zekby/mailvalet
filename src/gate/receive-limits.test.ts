// The gate's limits and failures: what it turns away, what waits for a later try, and what it keeps of a write that failed.
import { beforeEach, expect, test } from "bun:test";
import { MailServerError } from "../mail/server.ts";
import { ADDRESS, countOf, deliverTo, type GateRig, gateMail as mail, gateRig, INBOX, NOW, ownDomain, USER } from "../testing/gate.ts";
import { testEnv } from "../testing/mcp.ts";

let r: GateRig;
const deliver = (to: string, bytes: Uint8Array) => deliverTo(r, to, bytes);
const LATER = { retry: "This address cannot take mail now. Try again later." };
const BUSY = { retry: "This address takes no more mail this hour. Try again later." };
const onePerHour = () => r.db.sqlite.prepare("UPDATE mailbox SET accept = ?2 WHERE id = ?1").run(INBOX, JSON.stringify({ verified: true, perHour: 1 }));

beforeEach(async () => {
	r = await gateRig();
});

test("mail turned away does not use up what the inbox takes an hour; past it mail waits, it is not refused", async () => {
	onePerHour();
	for (let one = 0; one < 3; one += 1) expect(await deliver(ADDRESS, mail("", "Hello\r\n", "fail"))).toHaveProperty("reject");
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(await deliver(ADDRESS, mail("", "Second\r\n"))).toEqual(BUSY);
	expect(countOf(r, "SELECT count(*) AS n FROM gate_delivery")).toEqual({ n: 1 });
});

test("a write that failed and wrote nothing gives the hour back, so the next try of an inbox taking one mail an hour lands", async () => {
	onePerHour();
	const write = r.landing.deliver;
	r.landing.deliver = async () => {
		throw new MailServerError("method", "The mail server could not write the mail now.");
	};
	expect(await deliver(ADDRESS, mail())).toEqual(LATER);
	expect(countOf(r, "SELECT count(*) AS n FROM gate_delivery")).toEqual({ n: 0 });
	r.landing.deliver = write;
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(await deliver(ADDRESS, mail("", "Second\r\n"))).toEqual(BUSY);
});

test("a landing mailbox that is down is known before a claim or the hour is used", async () => {
	onePerHour();
	r.db.sqlite.prepare("UPDATE mailbox SET error = 'reconnect' WHERE via_id IS NULL").run();
	expect(await deliver(ADDRESS, mail())).toEqual(LATER);
	expect(r.opened()).toBe(0);
	r.db.sqlite.prepare("UPDATE mailbox SET error = NULL WHERE via_id IS NULL").run();
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
});

test("an inbox whose folder is still being made asks for a later try", async () => {
	r.db.sqlite.prepare("UPDATE mailbox SET folder_id = NULL WHERE id = ?1").run(INBOX);
	expect(await deliver(ADDRESS, mail())).toEqual({ retry: "This address is being set up. Try again later." });
	expect(r.landing.stored.length).toBe(0);
	expect(r.landing.folders.length).toBe(4);
});

test("unknown addresses, domains given to someone else, unverified senders and large mail are turned away", async () => {
	expect(await deliver("nobody@agents.example.com", mail())).toEqual({ reject: "No such address." });
	expect(await deliver(ADDRESS, mail("", "Hello\r\n", "fail"))).toEqual({ reject: "This address does not take mail from this sender." });
	// An Authentication-Results under any other name proves nothing.
	const forged = new TextEncoder().encode(new TextDecoder().decode(mail()).replace("mx.cloudflare.net;", "mx.forged.example;"));
	expect((await deliver(ADDRESS, forged)) as object).toHaveProperty("reject");
	expect(await deliverTo(r, ADDRESS, mail(), { size: 20 * 1024 * 1024 })).toHaveProperty("reject");
	expect(countOf(r, "SELECT sum(n) AS n FROM attempt WHERE key = ?1", `gate-turned-away:${INBOX}`)).toEqual({ n: 3 });
	r.env = testEnv(r.db, { INBOX_DOMAINS: "other.example.com" });
	expect(await deliver(ADDRESS, mail())).toEqual({ reject: "No such address." });
	expect(r.landing.stored.length).toBe(0);
});

test("a paused inbox turns mail away; one on an own domain takes mail only while the domain is proven and its person's", async () => {
	r.db.sqlite.prepare("UPDATE inbox_binding SET paused_at = 1 WHERE mailbox_id = ?1").run(INBOX);
	expect(await deliver(ADDRESS, mail())).toEqual({ reject: "This address takes no mail now." });
	r.db.sqlite.prepare("UPDATE inbox_binding SET paused_at = NULL WHERE mailbox_id = ?1").run(INBOX);
	ownDomain(r, "cloudflare");
	r.db.sqlite.prepare("UPDATE inbox_domain SET ownership = 'pending' WHERE id = 'd1'").run();
	expect(await deliver(ADDRESS, mail())).toEqual({ reject: "No such address." });
	r.db.sqlite.prepare("UPDATE inbox_domain SET ownership = 'verified' WHERE id = 'd1'").run();
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(countOf(r, "SELECT sum(n) AS n FROM attempt WHERE key = ?1", `gate-turned-away:${INBOX}`)).toEqual({ n: 1 });
});

test("a flood to all of one person's inboxes, or to one domain, waits before it is read", async () => {
	const hour = Math.floor(NOW / 3600);
	r.db.sqlite.prepare("INSERT INTO attempt (key, hour, n) VALUES (?1, ?2, 5000)").run(`gate-person:${USER}`, hour);
	expect(await deliver(ADDRESS, mail())).toEqual(BUSY);
	r.db.sqlite.prepare("DELETE FROM attempt").run();
	r.db.sqlite.prepare("INSERT INTO attempt (key, hour, n) VALUES (?1, ?2, 10000)").run("gate-domain:agents.example.com", hour);
	expect(await deliver(ADDRESS, mail())).toEqual(BUSY);
	r.db.sqlite.prepare("DELETE FROM attempt").run();
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(r.opened()).toBe(1);
});

test("a folder that is gone is made again; a password the server refuses asks for a later try", async () => {
	r.landing.folders.splice(2, 1);
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(r.landing.stored[0]?.folder).toBe(`made-Mailvalet-bot-${INBOX.slice(0, 4)}`);
	r.landing.deliver = async () => {
		throw new MailServerError("refused", "The mail server did not take the password.");
	};
	expect(await deliver(ADDRESS, mail("", "Other\r\n"))).toEqual(LATER);
	expect(countOf(r, "SELECT error FROM mailbox WHERE via_id IS NULL")).toEqual({ error: "reconnect" });
	// Nothing was written, so the claim went with it; the mailbox waits for its password now.
	expect(countOf(r, "SELECT count(*) AS n FROM gate_delivery")).toEqual({ n: 1 });
	expect(await deliver(ADDRESS, mail("", "Other\r\n"))).toEqual(LATER);
});

test("a write whose answer never came keeps its claim, so a try soon after does not write it twice", async () => {
	r.landing.deliver = async () => {
		throw new MailServerError("unreachable", "The mail server did not answer.");
	};
	expect(await deliver(ADDRESS, mail())).toEqual(LATER);
	expect(r.db.sqlite.prepare("SELECT state FROM gate_delivery").all()).toEqual([{ state: "pending" }]);
	expect(await deliver(ADDRESS, mail())).toEqual({ retry: "This mail is being delivered. Try again later." });
});
