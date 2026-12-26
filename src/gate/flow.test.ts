// An agent with access to an agent inbox, end to end over MCP against the fake JMAP server: it sees the inbox under its own
// address, finds only the mail the gate stamped for it, and never the landing mailbox's address, folders or other mail.
import { expect, test } from "bun:test";
import { setGrants } from "../grants/store.ts";
import { type FakeMail, serverHeadersOf } from "../testing/jmap.ts";
import { AGENT, NOW, rig, USER } from "../testing/mcp.ts";
import { gateKey, STAMP, stampLine } from "./stamp.ts";

const INBOX = "inbox1";
const ADDRESS = "bot@agents.example.com";

async function inboxRig() {
	const r = await rig(null, {}, { INBOX_DOMAINS: "agents.example.com" });
	r.jmap.folders.push({ id: "f-bot", name: "Mailvalet-bot-inbo", role: null, parentId: null });
	r.db.sqlite
		.prepare(
			`INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, kind, via_id, folder_id, accept)
			 VALUES (?1, ?2, ?3, ?3, 'inbox:' || ?1, '', '', '', ?3, '', 0, 'jmap', ?4, 'f-bot', '{}')`,
		)
		.run(INBOX, USER, ADDRESS, r.mailbox);
	r.db.sqlite.prepare("INSERT INTO inbox_binding (mailbox_id, user_id, shared) VALUES (?1, ?2, 'agents.example.com')").run(INBOX, USER);
	await setGrants(r.db, USER, AGENT, [{ mailboxId: INBOX, level: "full", rules: {}, expiresAt: null }], NOW);
	const key = await gateKey(r.env.TOKEN_KEY);
	const stamp = async (mail: FakeMail, inbox = INBOX) => {
		const line = await stampLine(key, { inbox, at: NOW, dmarc: true, body: "x" }, serverHeadersOf(mail));
		mail.extraHeaders = [{ name: STAMP, value: line.slice(STAMP.length + 1) }];
	};
	await stamp(r.jmap.add({ id: "gated", mailboxIds: { "f-bot": true }, to: [{ name: null, email: ADDRESS }, { name: null, email: "me@example.com" }] }));
	await stamp(r.jmap.add({ id: "elsewhere", mailboxIds: { "f-bot": true } }), "inbox2");
	r.jmap.add({ id: "moved", mailboxIds: { "f-bot": true } });
	r.jmap.add({ id: "mine", mailboxIds: { inbox: true } });
	return r;
}

test("the agent finds only the inbox's stamped mail, under the inbox's own address", async () => {
	const r = await inboxRig();
	const found = (await r.call("search_mail", { mailbox: ADDRESS })) as { mails: { mail: string; folder: string }[] };
	expect(found.mails.map((one) => [one.mail, one.folder])).toEqual([["gated", "Inbox"]]);
	expect((await r.call("read_mail", { mailbox: INBOX, mail: "mine" })).error).toContain("No such mail");
	expect((await r.call("read_mail", { mailbox: INBOX, mail: "moved" })).error).toContain("No such mail");
	await expect(r.call("search_mail", { mailbox: INBOX, folder: "Invoices" })).resolves.toMatchObject({ error: expect.stringContaining("No such folder") });
});

test("the inbox is listed as itself: its address, its Inbox, no landing mailbox, and no sending without a carrier", async () => {
	const r = await inboxRig();
	const listed = await r.call("list_mailboxes");
	expect(listed).toMatchObject({ mailboxes: [{ mailbox: INBOX, address: ADDRESS, access: "draft", state: "ready", folders: [{ name: "Inbox", role: "inbox" }] }] });
	const text = JSON.stringify(listed);
	for (const hidden of ["me@example.com", "Invoices", "Mailvalet-bot", "f-bot"]) expect(text).not.toContain(hidden);
	expect(await r.tools()).not.toContain("send_mail");
});

test("an inbox's own identity also leaves unsafe names out of Drafts", async () => {
	const r = await inboxRig();
	r.db.sqlite.prepare("UPDATE mailbox SET name = ?1 WHERE id = ?2").run("Team\u2028note", INBOX);
	const result = await r.call("draft_mail", { mailbox: INBOX, to: ["reader@example.com"], subject: "Example", body: "Hello." });
	expect(r.jmap.mail(String(result.draft))?.from).toEqual([{ email: ADDRESS, name: null }]);
});

test("an inbox on a domain the copy no longer shares opens nothing", async () => {
	const r = await inboxRig();
	r.env.INBOX_DOMAINS = "other.example.com";
	expect((await r.call("list_mailboxes")) as object).toEqual({ mailboxes: [] });
});
