// A sender rule on a mailbox whose server's results Mailvalet does not trust, as Microsoft 365's: search and read show only mail
// whose DKIM and DMARC Mailvalet passed itself (src/mail/sender-check.ts), within each call's budget, and count the rest.
import { beforeAll, expect, test } from "bun:test";
import type { Level, Rules } from "../grants/rules.ts";
import { CHECK_BYTES_MAX, CHECKS_MAX } from "../mail/sender-check.ts";
import { type Rig, rig } from "../testing/mcp.ts";
import { SHOP, SHOP_RULE, type ShopMail, shopMail, withRaws } from "../testing/signed.ts";

let mail: ShopMail;

beforeAll(async () => {
	mail = await shopMail();
});

/** The fake server, with no authserv-id trusted for it, its whole mails and the shop's DNS. */
async function untrusted(level: Level, rules: Rules) {
	const r = await rig(level, rules, { TRUSTED_AUTHSERV_IDS: "" });
	return { r, raws: withRaws(r.jmap, mail.records) };
}

const ids = (answer: Record<string, unknown>): string[] => ((answer.mails ?? []) as { mail: string }[]).map((one) => one.mail);
const unverified = (r: Rig) => r.db.sqlite.prepare("SELECT tool, json_extract(detail, '$.shield.unverified') AS n FROM activity ORDER BY id").all();

test("search and read show the mail the shop signed, and keep back the rest as unverified", async () => {
	const { r, raws } = await untrusted("read", { from: SHOP_RULE });
	const add = (id: string, minute: number, bytes: string | null, from = SHOP, claimed?: number) => {
		r.jmap.add({ id, from, receivedAt: `2026-11-10T10:0${minute}:00Z` });
		if (bytes !== null) raws.put(id, bytes, claimed);
	};
	const huge = `${mail.signed}${"x".repeat(CHECK_BYTES_MAX)}`;
	add("good", 0, mail.signed);
	add("plain", 1, mail.unsigned);
	add("changed", 2, mail.tampered);
	add("big", 3, huge);
	add("liar", 4, huge, SHOP, 100);
	add("other", 5, mail.signed, [{ name: "Shop", email: "ceo@shop.example.com" }]);
	add("none", 6, null);
	const hidden = ["plain", "changed", "big", "liar", "other", "none"];

	expect(ids(await r.call("search_mail", { mailbox: r.mailbox }))).toEqual(["good"]);
	expect(ids(await r.call("read_mail", { mailbox: r.mailbox, mail: "good" }))).toEqual(["good"]);
	for (const id of hidden) expect((await r.call("read_mail", { mailbox: r.mailbox, mail: id })).error).toContain("No such mail");

	// Each call reads each mail whole once: read_mail's head and whole mail share one check.
	expect(raws.reads()).toBe(2 * (hidden.length + 1));
	expect(unverified(r)).toEqual([{ tool: "search_mail", n: hidden.length }, { tool: "read_mail", n: null }, ...hidden.map(() => ({ tool: "read_mail", n: 1 }))]);
	expect(JSON.stringify(r.db.sqlite.prepare("SELECT detail, note FROM activity").all())).not.toContain("shop.example.com");
});

test("one call checks at most its budget of mails, and the next page checks the rest", async () => {
	const { r, raws } = await untrusted("read", { from: SHOP_RULE });
	const all = Array.from({ length: CHECKS_MAX + 2 }, (_, at) => `m${String(at).padStart(2, "0")}`);
	for (const [at, id] of all.entries()) {
		r.jmap.add({ id, from: SHOP, receivedAt: `2026-11-10T10:${String(59 - at).padStart(2, "0")}:00Z` });
		raws.put(id, mail.signed);
	}
	const first = await r.call("search_mail", { mailbox: r.mailbox });
	expect(ids(first)).toEqual(all.slice(0, CHECKS_MAX));
	expect(raws.reads()).toBe(CHECKS_MAX);
	expect(new Set(raws.asked).size).toBe(raws.asked.length);
	const next = await r.call("search_mail", { mailbox: r.mailbox, offset: first.next_offset });
	expect(ids(next)).toEqual(all.slice(CHECKS_MAX));
});

test("a search that spends its budget on mail it cannot show says so, and its next_offset reaches the match past the budget", async () => {
	const { r, raws } = await untrusted("read", { from: SHOP_RULE });
	const plain = Array.from({ length: CHECKS_MAX }, (_, at) => `p${String(at).padStart(2, "0")}`);
	for (const [at, id] of plain.entries()) {
		r.jmap.add({ id, from: SHOP, receivedAt: `2026-11-10T10:${String(59 - at).padStart(2, "0")}:00Z` });
		raws.put(id, mail.unsigned);
	}
	r.jmap.add({ id: "good", from: SHOP, receivedAt: "2026-11-10T09:00:00Z" });
	raws.put("good", mail.signed);
	const first = await r.call("search_mail", { mailbox: r.mailbox, wait_seconds: 5 });
	expect(ids(first)).toEqual([]);
	expect(first).toMatchObject({ incomplete: true, note: expect.stringContaining("next_offset"), next_offset: expect.any(String) });
	expect(raws.reads()).toBe(CHECKS_MAX);
	const next = await r.call("search_mail", { mailbox: r.mailbox, offset: first.next_offset });
	expect({ next, reads: raws.reads(), asked: raws.asked, seen: r.jmap.seen }).toMatchObject({ next: { mails: [{ mail: "good" }] }, reads: CHECKS_MAX + 1 });
	expect(next.incomplete).toBeUndefined();
	expect(next.next_offset).toBeUndefined();
	expect(raws.reads()).toBe(CHECKS_MAX + 1);
});

test("without a sender rule no mail is read whole and DNS is not asked", async () => {
	const { r, raws } = await untrusted("full", { folders: ["inbox"], send: { replyOnly: true } });
	r.jmap.add({ id: "plain", from: SHOP });
	raws.put("plain", mail.unsigned);
	expect(ids(await r.call("search_mail", { mailbox: r.mailbox }))).toEqual(["plain"]);
	expect(ids(await r.call("read_mail", { mailbox: r.mailbox, mail: "plain" }))).toEqual(["plain"]);
	const answer = await r.call("draft_mail", { mailbox: r.mailbox, reply_to: "plain", body: "Thanks." });
	expect((await r.call("send_mail", { mailbox: r.mailbox, draft: answer.draft })).state).toBe("sent");
	expect(raws.reads()).toBe(0);
	expect(raws.asked).toEqual([]);
});

test("a login refused while a mail is read whole marks the mailbox to be connected again", async () => {
	const { r, raws } = await untrusted("read", { from: SHOP_RULE });
	r.jmap.add({ id: "good", from: SHOP });
	raws.put("good", mail.signed);
	raws.refuse();
	expect((await r.call("read_mail", { mailbox: r.mailbox, mail: "good" })).error).toContain("connect this mailbox again");
	expect(r.db.sqlite.prepare("SELECT error FROM mailbox").all()).toEqual([{ error: "reconnect" }]);
});
