// Thread fallback over IMAP against a real server (src/testing/imap.ts): RFC 5322 References and In-Reply-To search.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { MailServer } from "../mail/server.ts";
import { emptyMailbox, FRIEND, live, loginOf, ME, START_MS, type TestMailbox } from "../testing/imap.ts";
import { imapServer } from "./server.ts";

live("threading over IMAP falls back to RFC 5322 References and In-Reply-To headers", () => {
	let box: TestMailbox;
	let server: MailServer;

	beforeAll(async () => {
		box = await emptyMailbox(ME);
		server = imapServer(loginOf(ME));
	}, START_MS);

	afterAll(async () => {
		await server.close();
		await box.close();
	});

	test("threads resolve root, replies and unrelated mails by References and In-Reply-To", async () => {
		await box.add("INBOX", { from: FRIEND, to: ME, subject: "Alpha launch plan", text: "First", at: "2026-11-11T10:00:00Z", messageId: "<root@thread.example>" });
		await box.add("INBOX", { from: ME, to: FRIEND, subject: "Re: Alpha launch plan", text: "Second", at: "2026-11-11T11:00:00Z", messageId: "<second@thread.example>", inReplyTo: "<root@thread.example>", references: ["<root@thread.example>"] });
		await box.add("INBOX", { from: FRIEND, to: ME, subject: "Follow-up: Alpha launch plan", text: "Third", at: "2026-11-11T12:00:00Z", messageId: "<third@thread.example>", inReplyTo: "<second@thread.example>", references: ["<root@thread.example>", "<second@thread.example>"] });
		await box.add("INBOX", { from: FRIEND, to: ME, subject: "Unrelated note", text: "Other", at: "2026-11-11T13:00:00Z", messageId: "<other@thread.example>" });
		const found = await server.search({ filter: { inMailbox: "INBOX" }, limit: 20, position: 0, withHeaders: false });
		const bySubject = (subject: string) => {
			const mail = found.mails.find((one) => one.subject === subject);
			if (!mail) throw new Error(`missing mail "${subject}"`);
			return mail;
		};
		const root = bySubject("Alpha launch plan");
		const second = bySubject("Re: Alpha launch plan");
		const third = bySubject("Follow-up: Alpha launch plan");
		const other = bySubject("Unrelated note");
		const expected = [root.id, second.id, third.id];
		expect(await server.threadMailIds(root.threadId, root)).toEqual(expected);
		expect(await server.threadMailIds(second.threadId, second)).toEqual(expected);
		expect(await server.threadMailIds(third.threadId, third)).toEqual(expected);
		expect(await server.threadMailIds(other.threadId, other)).toEqual([other.id]);
	});
});
