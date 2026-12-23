// The tools an agent calls, on a mailbox over IMAP and SMTP against a real server (src/testing/imap.ts).
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { runAsk } from "../asks/run.ts";
import { asksOf, decide } from "../asks/store.ts";
import type { Env } from "../core/env.ts";
import { setGrants } from "../grants/store.ts";
import { setOutreach } from "../mail/outreach.ts";
import type { MailServer } from "../mail/server.ts";
import { saveMailbox } from "../mailboxes/store.ts";
import { buildServer } from "../mcp/server.ts";
import { addUser, createD1 } from "../testing/d1.ts";
import { INVITE, pdfOf } from "../testing/files.ts";
import { emptyMailbox, FRIEND, live, loginOf, ME, PASSWORD, START_MS, seedInbox, type TestMailbox } from "../testing/imap.ts";
import { AGENT, type Client, mcpClient, NOW, testEnv, USER } from "../testing/mcp.ts";
import type { ImapLogin } from "./login.ts";
import * as imap from "./server.ts";

const real = imap.imapServer;
const NOBODY = "nobody@example.com";

live("an agent's tools on a mailbox over IMAP and SMTP", () => {
	let box: TestMailbox;
	let friend: TestMailbox;
	let agent: Client;
	let env: Env;
	let mailbox: string;
	/** The test server takes every recipient: a refusal is planted where the mail server would report it. */
	const refusing: string[] = [];

	beforeAll(async () => {
		// The stored mailbox names servers on the usual ports; here the test server stands in for them.
		const standIn = (login: ImapLogin): MailServer => {
			const server = real({ ...loginOf(ME), user: login.user, secret: login.secret, address: login.address });
			return { ...server, send: async (out) => ({ refused: [...(await server.send(out)).refused, ...refusing] }) };
		};
		mock.module("./server.ts", () => ({ ...imap, imapServer: standIn }));
		box = await emptyMailbox(ME);
		friend = await emptyMailbox(FRIEND);
		await seedInbox(box);
		const db = createD1();
		addUser(db, USER);
		env = testEnv(db);
		const saved = await saveMailbox(env, { userId: USER, address: ME, name: ME, username: ME, secret: PASSWORD }, { kind: "imap", imapHost: "imap.example.com", smtp: { host: "smtp.example.com", port: 465, secure: true } }, NOW);
		mailbox = "id" in saved ? saved.id : "";
		await setGrants(db, USER, AGENT, [{ mailboxId: mailbox, level: "full", rules: { codes: true }, expiresAt: null }], NOW);
		const handler = createMcpHandler(() => buildServer(env, { userId: USER, clientId: AGENT }, NOW));
		agent = mcpClient((request) => handler.fetch(request));
	}, START_MS);
	afterAll(async () => {
		// A module mock outlives the file: the real server is put back for the files that follow.
		mock.module("./server.ts", () => ({ ...imap, imapServer: real }));
		await box.close();
		await friend.close();
	});

	type Listed = { mails: { mail: string; subject: string; preview: string; folder: string; unread: boolean; has_attachment: boolean }[]; next_offset?: string; incomplete?: boolean };
	const search = async (args: Record<string, unknown>) => (await agent.call("search_mail", { mailbox, ...args })) as Listed;

	test("it lists the mailbox with its folders, finds mail and reads it", async () => {
		const listed = (await agent.call("list_mailboxes")) as { mailboxes: { address: string; folders: { name: string; role?: string; unread: number; total: number }[] }[] };
		expect(listed.mailboxes[0]?.address).toBe(ME);
		expect(listed.mailboxes[0]?.folders).toContainEqual({ name: "INBOX", role: "inbox", unread: 2, total: 3 });
		const found = await search({});
		expect(found.mails.map((one) => [one.subject, one.folder])).toEqual([["Your order", "INBOX"], ["Invoice für März", "INBOX"], ["Lunch on Friday", "INBOX"], ["Old plan", "Work"]]);
		expect(found.mails[1]?.preview).toContain("The invoice is attached.");
		expect(found.incomplete).toBeUndefined();
		expect((await search({ folder: "work" })).mails.map((one) => one.subject)).toEqual(["Old plan"]);
		expect((await search({ unread: true, since: "2026-11-10T11:00:00Z" })).mails.map((one) => one.subject)).toEqual(["Your order"]);
		const invoice = found.mails[1]?.mail;
		const read = (await agent.call("read_mail", { mailbox, mail: invoice })) as { mails: { body: string; attachments: { file: string }[] }[] };
		expect(read.mails[0]?.body).toContain("The invoice is attached. Grüße");
		expect(read.mails[0]?.attachments.map((file) => file.file)).toEqual(["rechnung-märz.txt", "data.bin"]);
		const file = (await agent.call("get_attachment", { mailbox, mail: invoice, file: "rechnung-märz.txt" })) as { text: string };
		expect(file.text).toContain("total: 42 EUR");
		// Reading marks nothing read.
		expect((await search({ unread: true })).mails).toHaveLength(2);
	});

	test("it pages to the end of a search whose newest mail does not match, and stops there", async () => {
		const first = await search({ has_attachment: true, limit: 1 });
		expect(first.mails.map((one) => one.subject)).toEqual(["Invoice für März"]);
		expect(first.next_offset).toBeUndefined();
		expect(await search({ has_attachment: true, folder: "Work" })).toEqual({ mails: [] });
	});

	test("it reads a sign-in code out of an HTML mail", async () => {
		expect(await agent.call("get_code", { mailbox, minutes: 30 })).toMatchObject({ found: true, code: "482913" });
	});

	test("it answers a mail with a draft and sends it", async () => {
		const lunch = (await search({ query: "lunch" })).mails[0]?.mail;
		const draft = (await agent.call("draft_mail", { mailbox, reply_to: lunch, body: "Yes, **Friday** works." })) as { draft: string; to: string[]; subject: string };
		expect(draft).toMatchObject({ to: [FRIEND], subject: "Re: Lunch on Friday" });
		expect(await box.subjects("Drafts")).toEqual(["Re: Lunch on Friday"]);
		expect(await agent.call("send_mail", { mailbox, draft: draft.draft })).toMatchObject({ state: "sent", from: ME, to: [FRIEND] });
		expect(await box.subjects("Drafts")).toEqual([]);
		expect(await box.subjects("Sent")).toEqual(["Re: Lunch on Friday"]);
		expect(await friend.subjects("INBOX")).toContain("Re: Lunch on Friday");
		expect(((await agent.call("send_mail", { mailbox, draft: draft.draft })) as { error: string }).error).toContain("No such draft");
	});

	test("it says which recipients the mail server refused, and does not offer the draft again", async () => {
		const draft = (await agent.call("draft_mail", { mailbox, to: [FRIEND, NOBODY], subject: "For two", body: "Hello." })) as { draft: string };
		refusing.push(NOBODY);
		try {
			const sent = (await agent.call("send_mail", { mailbox, draft: draft.draft })) as { state: string; to: string[]; refused: string[]; note: string };
			expect(sent).toMatchObject({ state: "sent", to: [FRIEND], refused: [NOBODY] });
			expect(sent.note).toContain("refused 1 of the 2 recipients");
		} finally {
			refusing.length = 0;
		}
		expect(await friend.subjects("INBOX")).toContain("For two");
		expect(((await agent.call("send_mail", { mailbox, draft: draft.draft })) as { error: string }).error).toContain("No such draft");
	});

	test("a recipient the mail server refused is not counted as reached, sent at once or after a yes", async () => {
		await setOutreach(env.DB, USER, mailbox, { addressDays: 7 });
		const write = async (to: string[]) => ((await agent.call("draft_mail", { mailbox, to, subject: "Outreach", body: "Hello." })) as { draft: string }).draft;
		refusing.push(NOBODY.toUpperCase());
		try {
			expect(await agent.call("send_mail", { mailbox, draft: await write([FRIEND, NOBODY]) })).toMatchObject({ state: "sent", to: [FRIEND], refused: [NOBODY] });
			expect(await agent.call("send_mail", { mailbox, draft: await write(["other@example.com", NOBODY]), ask_first: true })).toMatchObject({ state: "waiting_for_person" });
			const ask = (await asksOf(env.DB, USER)).find((one) => one.state === "waiting");
			const running = await decide(env.DB, USER, ask?.id ?? "", true, NOW);
			if (!running) throw new Error("no ask");
			expect(await runAsk(env, running, NOW)).toMatchObject({ state: "sent" });
		} finally {
			refusing.length = 0;
		}
		expect(((await agent.call("send_mail", { mailbox, draft: await write([FRIEND]) })) as { error: string }).error).toContain(`Reached before: ${FRIEND}`);
		expect(await agent.call("send_mail", { mailbox, draft: await write([NOBODY]) })).toMatchObject({ state: "sent" });
		await setOutreach(env.DB, USER, mailbox, {});
	});

	test("it files mail, and learns the new id of a moved mail", async () => {
		const lunch = (await search({ query: "lunch", folder: "INBOX" })).mails[0]?.mail ?? "";
		const done = (await agent.call("organize_mail", { mailbox, mails: [lunch], mark: "read", move_to: "Work" })) as { changed: string[]; new_ids: Record<string, string> };
		expect(done.changed).toEqual([lunch]);
		const moved = done.new_ids[lunch] ?? "";
		const read = (await agent.call("read_mail", { mailbox, mail: moved })) as { mails: { subject: string }[] };
		expect(read.mails[0]?.subject).toBe("Lunch on Friday");
		expect(((await agent.call("read_mail", { mailbox, mail: lunch })) as { error: string }).error).toBeDefined();
		expect(((await agent.call("organize_mail", { mailbox, mails: [moved], move_to: "trash" })) as { error?: string }).error).toContain("Trash");
	});
	test("it reads a PDF and an invite sent as a form of the body, as over JMAP", async () => {
		await box.add("Work", {
			from: "Boss <boss@work.example>",
			to: "me@example.com",
			subject: "Planning",
			text: "See the plan.",
			alternatives: [{ content: INVITE, contentType: "text/calendar; method=REQUEST; charset=utf-8" }],
			files: [{ filename: "plan.pdf", content: Buffer.from(pdfOf(["Plan for 2027"])), contentType: "application/pdf" }],
			at: "2026-11-11T09:00:00Z",
			seen: true,
		});
		const planning = (await search({ query: "Planning", folder: "Work" })).mails[0]?.mail ?? "";
		const read = (await agent.call("read_mail", { mailbox, mail: planning })) as { mails: { attachments: { file: string; type: string }[] }[] };
		const files = read.mails[0]?.attachments ?? [];
		const pdf = (await agent.call("get_attachment", { mailbox, mail: planning, file: "plan.pdf" })) as { kind: string; text: string; pages: number };
		expect(pdf).toMatchObject({ kind: "text", pages: 1 });
		expect(pdf.text).toContain("Plan for 2027");
		const number = String(files.findIndex((one) => one.type.startsWith("text/calendar")) + 1);
		const invite = (await agent.call("get_attachment", { mailbox, mail: planning, file: number })) as { kind: string; method: string; events: { summary: string }[] };
		expect(invite).toMatchObject({ kind: "invite", method: "request", events: [{ summary: "Plan review" }, { summary: "Holiday" }] });
	});
	test("it reads a text file in the charset its part declares", async () => {
		await box.add("Work", {
			from: "Cafe <cafe@sender.example>",
			to: "me@example.com",
			subject: "Menu",
			text: "The menu.",
			files: [{ filename: "menu.txt", content: Buffer.from([0x63, 0x61, 0x66, 0xe9]), contentType: "text/plain; charset=iso-8859-1" }],
			at: "2026-11-11T10:00:00Z",
			seen: true,
		});
		const menu = (await search({ query: "Menu", folder: "Work" })).mails[0]?.mail ?? "";
		const file = (await agent.call("get_attachment", { mailbox, mail: menu, file: "menu.txt" })) as { text: string };
		expect(file.text).toContain("caf\u00e9");
	});
});
