// Protocol standards in MCP tools: OTP-Token, ConfirmAction JSON-LD, List-Unsubscribe filtering, HTML fallback, RFC 5322 References, and read-only JMAP accounts.
import { expect, test } from "bun:test";
import { BODY_BYTES } from "../mail/model.ts";
import { rig } from "../testing/mcp.ts";

test("get_code uses OTP-Token and ConfirmAction, and ignores List-Unsubscribe bulk mail", async () => {
	const r = await rig("codes");
	r.jmap.add({
		id: "bulk",
		subject: "Your verification code policy update",
		text: "Code 111111 is an example.",
		listUnsubscribe: "<https://news.example/unsub>",
		receivedAt: "2026-11-10T23:55:00Z",
	});
	r.jmap.add({
		id: "action",
		subject: "Confirm your account",
		text: "Click the button.",
		htmlAlt: '<script type="application/ld+json">{"@type":"ConfirmAction","handler":{"url":"https://app.example/verify?t=xyz"}}</script>',
		receivedAt: "2026-11-10T23:53:00Z",
	});
	expect(await r.call("get_code", { mailbox: r.mailbox, minutes: 60 })).toMatchObject({ found: true, link: "https://app.example/verify?t=xyz" });

	r.jmap.add({
		id: "tok",
		subject: "Welcome",
		text: "Hello!",
		otpToken: '"938271"; origin="https://auth.example"',
		receivedAt: "2026-11-10T23:56:00Z",
	});
	expect(await r.call("get_code", { mailbox: r.mailbox, minutes: 60 })).toMatchObject({ found: true, code: "938271", origin: "https://auth.example" });
});

test("read_mail falls back to HTML safely and reports HTML truncation", async () => {
	const r = await rig("read");
	r.jmap.add({ id: "m1", text: "", htmlAlt: "<p>Visible HTML body</p>" });
	const read = await r.call("read_mail", { mailbox: r.mailbox, mail: "m1" });
	const first = (read.mails as Record<string, unknown>[])[0];
	expect(String(first?.body)).toContain("Visible HTML body");
	expect(first?.truncated).toBeUndefined();

	r.jmap.add({ id: "sec", subject: "Welcome", text: "", htmlAlt: "<p>Your verification code is 482913</p>" });
	expect((await r.call("read_mail", { mailbox: r.mailbox, mail: "sec" })).error).toContain("No such mail");
	await r.grant("read", { codes: true });
	const allowed = (await r.call("read_mail", { mailbox: r.mailbox, mail: "sec" })).mails as Record<string, unknown>[];
	expect(String(allowed[0]?.body)).toContain("482913");

	r.jmap.add({ id: "big", subject: "Newsletter", text: "", htmlAlt: `<p>${"a".repeat(BODY_BYTES + 100)}</p>` });
	const big = (await r.call("read_mail", { mailbox: r.mailbox, mail: "big" })).mails as Record<string, unknown>[];
	expect(big[0]?.truncated).toBe(true);
});

test("draft_mail populates In-Reply-To fallback and caps RFC 5322 References", async () => {
	const r = await rig("draft");
	r.jmap.add({ id: "m2", messageId: ["m2@x"], inReplyTo: ["m1@x"], references: null });
	const replyFromInReplyTo = await r.call("draft_mail", { mailbox: r.mailbox, reply_to: "m2", body: "Got it" });
	expect(r.jmap.mail(String(replyFromInReplyTo.draft))?.references).toEqual(["m1@x", "m2@x"]);

	const longRefs = Array.from({ length: 25 }, (_, i) => `r${i}@x`);
	r.jmap.add({ id: "m3", messageId: ["m3@x"], references: longRefs });
	const capped = await r.call("draft_mail", { mailbox: r.mailbox, reply_to: "m3", body: "Capped" });
	const savedRefs = r.jmap.mail(String(capped.draft))?.references ?? [];
	expect(savedRefs).toHaveLength(20);
	expect([savedRefs[0], savedRefs.at(-1)]).toEqual(["r0@x", "m3@x"]);
});

test("draft_mail drops a multiline JMAP identity name in full but still sends from the reply alias", async () => {
	const r = await rig("full");
	r.jmap.identities.push({ id: "alias", email: "ALIAS@example.com", name: "Example team\r\nSecond line" });
	r.jmap.add({ id: "question", to: [{ name: null, email: "alias@example.com" }] });
	const reply = await r.call("draft_mail", { mailbox: r.mailbox, reply_to: "question", body: "Thanks." });
	expect(reply.from).toBe("alias@example.com");
	expect(r.jmap.mail(String(reply.draft))?.from).toEqual([{ email: "alias@example.com", name: null }]);
	expect(await r.call("send_mail", { mailbox: r.mailbox, draft: reply.draft })).toMatchObject({ state: "sent", from: "alias@example.com" });
});

test("draft_mail keeps short Unicode names but never the prefix of a long identity name", async () => {
	const r = await rig("draft");
	const input = { mailbox: r.mailbox, to: ["reader@example.com"], subject: "Example", body: "Hello." };
	const limit = "界".repeat(80);
	for (const [name, expected] of [[`${limit}x`, null], [limit, limit], ["  Café 東京  ", "Café 東京"], ["   ", null]] as const) {
		r.jmap.identities = [{ id: "team", email: "me@example.com", name }];
		const draft = await r.call("draft_mail", input);
		expect(r.jmap.mail(String(draft.draft))?.from).toEqual([{ email: "me@example.com", name: expected }]);
	}
});

test("send_mail checks the stored From without repeating its contents or spending the draft", async () => {
	const r = await rig("full");
	const written = await r.call("draft_mail", { mailbox: r.mailbox, to: ["reader@example.com"], subject: "Example", body: "Hello." });
	const mail = r.jmap.mail(String(written.draft));
	if (!mail) throw new Error("no draft");
	const send = () => r.call("send_mail", { mailbox: r.mailbox, draft: mail.id });
	const address = { email: "me@example.com", name: null };
	mail.from = [{ ...address, name: "Example note".repeat(10) }];
	const refused = await send();
	expect(refused.error).toContain("draft_mail");
	expect(refused.error).not.toContain("Example note");
	mail.from = [address, { email: "other@example.com", name: "Other" }];
	expect((await send()).error).toContain("draft_mail");
	expect(r.jmap.sent).toEqual([]);
	mail.from = [address];
	expect((await send()).state).toBe("sent");
});

test("read-only JMAP accounts work without submission capability", async () => {
	const r = await rig("read");
	r.jmap.readOnly = true;
	r.jmap.add({ id: "m1", subject: "Hello" });
	expect(await r.call("list_mailboxes")).toMatchObject({ mailboxes: [{ mailbox: r.mailbox, state: "ready" }] });
	expect((await r.call("search_mail", { mailbox: r.mailbox })).mails).toHaveLength(1);
	await r.grant("full");
	expect(await r.call("list_mailboxes")).toMatchObject({ mailboxes: [{ mailbox: r.mailbox, state: "ready", sends: { as: [] } }] });
	r.jmap.readOnly = "account";
	expect(await r.call("list_mailboxes")).toMatchObject({ mailboxes: [{ mailbox: r.mailbox, state: "ready", sends: { as: [] } }] });
});

test("get_code extracts ConfirmAction on neutral-subject mail without leaking normal mail", async () => {
	const r = await rig("codes");
	r.jmap.add({
		id: "order",
		subject: "Order #482913",
		text: "Code 482913 at https://shop.example/verify-order?id=1",
		receivedAt: "2026-11-10T23:54:00Z",
	});
	expect(await r.call("get_code", { mailbox: r.mailbox, minutes: 60 })).toMatchObject({ found: false });

	r.jmap.add({
		id: "bulk-action",
		subject: "Welcome",
		text: "Click the button.",
		listUnsubscribe: "<https://news.example/unsub>",
		htmlAlt: '<script type="application/ld+json">{"@type":"ConfirmAction","handler":{"url":"https://news.example/confirm"}}</script>',
		receivedAt: "2026-11-10T23:55:00Z",
	});
	expect(await r.call("get_code", { mailbox: r.mailbox, minutes: 60 })).toMatchObject({ found: false });

	r.jmap.add({
		id: "neutral-action",
		subject: "Welcome",
		text: "Click the button.",
		htmlAlt: '<script type="application/ld+json">{"@type":"ConfirmAction","handler":{"url":"https://app.example/confirm-neutral?t=1"}}</script>',
		receivedAt: "2026-11-10T23:56:00Z",
	});
	expect(await r.call("get_code", { mailbox: r.mailbox, minutes: 60 })).toMatchObject({ found: true, link: "https://app.example/confirm-neutral?t=1" });

	const r2 = await rig("codes");
	for (let i = 0; i < 4; i++) {
		r2.jmap.add({ id: `n${i}`, subject: `Update ${i}`, text: "Nothing to verify here.", receivedAt: `2026-11-10T23:5${9 - i}:00Z` });
	}
	r2.jmap.add({ id: "sec", subject: "Your verification code", text: "Your verification code is 554433.", receivedAt: "2026-11-10T23:50:00Z" });
	expect(await r2.call("get_code", { mailbox: r2.mailbox, minutes: 60 })).toMatchObject({ found: true, code: "554433" });
});
