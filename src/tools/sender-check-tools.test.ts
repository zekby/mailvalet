// A sender rule on a mailbox whose server's results Mailvalet does not trust: every other tool that reads mail, a sender-only send
// rule and polled events reach only mail whose DKIM and DMARC Mailvalet passed itself (src/mail/sender-check.ts).
import { beforeAll, expect, test } from "bun:test";
import { RECEIVED } from "../events/model.ts";
import type { Level, Rules } from "../grants/rules.ts";
import type { FakeMail } from "../testing/jmap.ts";
import { type Client, rig } from "../testing/mcp.ts";
import { SHOP, SHOP_RULE, type ShopMail, shopMail, withRaws } from "../testing/signed.ts";

let mail: ShopMail;

beforeAll(async () => {
	mail = await shopMail();
});

/** The fake server, with no authserv-id trusted for it, and a way to add a mail of the shop with the whole mail it gives. */
async function untrusted(level: Level, rules: Rules) {
	const r = await rig(level, rules, { TRUSTED_AUTHSERV_IDS: "" });
	const raws = withRaws(r.jmap, mail.records);
	const add = (id: string, bytes: string, more: Partial<FakeMail> = {}) => {
		r.jmap.add({ id, from: SHOP, ...more });
		raws.put(id, bytes);
	};
	return { r, raws, add };
}

test("get_code, get_attachment, organize_mail and draft_mail reach only the mail the shop signed", async () => {
	const { r, add } = await untrusted("draft", { from: SHOP_RULE, codes: true });
	r.jmap.blobs.set("b1", "a,b\n1,2");
	const attachments = [{ blobId: "b1", type: "text/csv", name: "numbers.csv", size: 7 }];
	add("code", mail.signed, { subject: "Your verification code", text: "Your verification code is 482913.", receivedAt: "2026-11-10T23:55:00Z" });
	add("forged", mail.unsigned, { subject: "Your verification code", text: "Your verification code is 111111.", receivedAt: "2026-11-10T23:58:00Z" });
	add("good", mail.signed, { attachments });
	add("plain", mail.unsigned, { attachments });

	expect(await r.call("get_code", { mailbox: r.mailbox, minutes: 60 })).toMatchObject({ found: true, code: "482913" });
	expect(await r.call("get_attachment", { mailbox: r.mailbox, mail: "good", file: "numbers.csv" })).toMatchObject({ kind: "text" });
	expect((await r.call("get_attachment", { mailbox: r.mailbox, mail: "plain", file: "numbers.csv" })).error).toContain("No such mail");
	expect(await r.call("organize_mail", { mailbox: r.mailbox, mails: ["good", "plain"], mark: "read" })).toMatchObject({ changed: ["good"], not_changed: ["plain"] });
	expect((await r.call("draft_mail", { mailbox: r.mailbox, reply_to: "plain", body: "Thanks." })).error).toContain("No such mail");
	expect(await r.call("draft_mail", { mailbox: r.mailbox, reply_to: "good", body: "Thanks." })).toMatchObject({ to: [SHOP[0]?.email] });
	expect(r.jmap.mail("plain")?.keywords.$seen).toBeUndefined();

	const rows = r.db.sqlite.prepare("SELECT tool, json_extract(detail, '$.shield.unverified') AS n FROM activity ORDER BY id").all();
	expect(rows).toEqual([
		{ tool: "get_code", n: 1 },
		{ tool: "get_attachment", n: null },
		{ tool: "get_attachment", n: 1 },
		{ tool: "organize_mail", n: 1 },
		{ tool: "draft_mail", n: 1 },
		{ tool: "draft_mail", n: null },
	]);
});

test("a sender-only grant answers a sender Mailvalet passed, and no unchecked one", async () => {
	const { r, add } = await untrusted("full", { send: { senderOnly: true } });
	add("q", mail.signed, { subject: "Question" });
	add("p", mail.unsigned, { subject: "Question" });
	const checked = await r.call("draft_mail", { mailbox: r.mailbox, reply_to: "q", body: "Sure" });
	expect((await r.call("send_mail", { mailbox: r.mailbox, draft: checked.draft })).state).toBe("sent");
	const unchecked = await r.call("draft_mail", { mailbox: r.mailbox, reply_to: "p", body: "Sure" });
	expect((await r.call("send_mail", { mailbox: r.mailbox, draft: unchecked.draft })).error).toContain("passed DMARC");
	expect(r.jmap.sent.map((one) => one.to)).toEqual([[SHOP[0]?.email]]);
});

type Polled = { events: { data: { mail: string } }[]; cursor: string };

const poll = async (client: Client, mailbox: string, cursor: string | null = null) =>
	(await client.rpc("events/poll", { name: RECEIVED, arguments: { mailbox }, ...(cursor === null ? {} : { cursor }) })).result as unknown as Polled;

test("a poll tells only new mail the shop signed, and counts the rest as unverified", async () => {
	const { r, raws, add } = await untrusted("read", { from: SHOP_RULE });
	const start = await poll(r, r.mailbox);
	add("good", mail.signed, { receivedAt: "2026-11-10T12:00:00Z" });
	add("plain", mail.unsigned, { receivedAt: "2026-11-10T11:00:00Z" });
	add("changed", mail.tampered, { receivedAt: "2026-11-10T11:30:00Z" });
	const next = await poll(r, r.mailbox, start.cursor);
	expect(next.events.map((event) => event.data.mail)).toEqual(["good"]);
	expect(raws.reads()).toBe(3);
	expect(r.db.sqlite.prepare("SELECT tool, json_extract(detail, '$.shield') AS shield FROM activity").all()).toEqual([{ tool: RECEIVED, shield: '{"unverified":2}' }]);
});
