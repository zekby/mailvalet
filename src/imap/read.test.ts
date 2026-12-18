// Reading a mailbox over IMAP against a real server (src/testing/imap.ts): the reading half of the mail server contract.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Filter } from "../mail/model.ts";
import type { MailServer } from "../mail/server.ts";
import { emptyMailbox, FRIEND, live, loginOf, ME, START_MS, seedInbox, stale, type TestMailbox } from "../testing/imap.ts";
import { imapServer } from "./server.ts";

const HIDDEN = ["Trash", "Junk"];

live("reading a mailbox over IMAP", () => {
	let box: TestMailbox;
	let friend: TestMailbox;
	let server: MailServer;
	const find = async (filter: Filter | null, limit = 10, position = 0) => server.search({ filter, limit, position, withHeaders: false });
	const subjects = async (filter: Filter | null) => (await find(filter)).mails.map((mail) => mail.subject);
	const one = async (subject: string) => {
		const mail = (await find({ subject })).mails[0];
		if (!mail) throw new Error(`no mail "${subject}"`);
		return mail;
	};

	beforeAll(async () => {
		box = await emptyMailbox(ME);
		friend = await emptyMailbox(FRIEND);
		await seedInbox(box);
		server = imapServer(loginOf(ME));
	}, START_MS);
	afterAll(async () => {
		await server.close();
		await box.close();
		await friend.close();
	});
	test("folders have roles, and counts are read apart", async () => {
		const shape = await server.shape();
		expect(shape.folders.map((folder) => [folder.id, folder.role]).sort()).toEqual([["Drafts", "drafts"], ["INBOX", "inbox"], ["Junk", "junk"], ["Sent", "sent"], ["Trash", "trash"], ["Work", null]]);
		expect(shape.identities).toEqual([{ id: ME, email: ME, name: "" }]);
		expect(await server.counts()).toMatchObject({ INBOX: { total: 3, unread: 2 }, Work: { total: 1, unread: 0 } });
	});

	test("a search reads every folder the filter opens, newest first, and pages", async () => {
		const all = await find({ inMailboxOtherThan: HIDDEN });
		expect(all).toMatchObject({ total: 4, partial: false });
		expect(all.mails.map((mail) => mail.subject)).toEqual(["Your order", "Invoice für März", "Lunch on Friday", "Old plan"]);
		expect(all.mails.map((mail) => Object.keys(mail.mailboxIds)[0])).toEqual(["INBOX", "INBOX", "INBOX", "Work"]);
		const second = await find({ inMailboxOtherThan: HIDDEN }, 2, 2);
		expect(second.mails.map((mail) => mail.subject)).toEqual(["Lunch on Friday", "Old plan"]);
		expect(second.total).toBe(4);
		const first = await find({ inMailboxOtherThan: HIDDEN }, 1, 0);
		expect(first.mails.map((mail) => mail.subject)).toEqual(["Your order"]);
		expect(first.total).toBeGreaterThan(1);
	});

	test("a search asks by words, sender, folder, read mark, time and files", async () => {
		expect(await subjects({ text: "lunch" })).toEqual(["Lunch on Friday"]);
		expect(await subjects({ from: "boss@work.example" })).toEqual(["Invoice für März", "Old plan"]);
		expect(await subjects({ operator: "AND", conditions: [{ inMailbox: "INBOX" }, { from: "boss@work.example" }] })).toEqual(["Invoice für März"]);
		expect(await subjects({ subject: "für" })).toEqual(["Invoice für März"]);
		expect(await subjects({ notKeyword: "$seen" })).toEqual(["Your order", "Lunch on Friday"]);
		expect(await subjects({ hasKeyword: "$seen" })).toEqual(["Invoice für März", "Old plan"]);
		expect(await subjects({ hasAttachment: true })).toEqual(["Invoice für März"]);
		// IMAP asks by day; the time is cut on the mail itself.
		expect(await subjects({ after: "2026-11-10T11:30:00Z" })).toEqual(["Your order", "Invoice für März"]);
		expect(await subjects({ before: "2026-11-10T11:30:00Z" })).toEqual(["Lunch on Friday", "Old plan"]);
		expect(await subjects({ operator: "AND", conditions: [{ after: "2026-11-01T00:00:00Z" }, { after: "2026-11-10T11:30:00Z" }, { operator: "OR", conditions: [{ to: ME }, { cc: ME }] }] })).toEqual(["Your order", "Invoice für März"]);
		expect((await find({ inMailbox: "Trash" })).total).toBe(0);
	});

	test("a search reads further back when the newest mail it found is not what the filter means", async () => {
		// The newest mail has no file; the one that has is behind it.
		const files = await find({ hasAttachment: true }, 1);
		expect(files.mails.map((mail) => mail.subject)).toEqual(["Invoice für März"]);
		expect(files).toMatchObject({ total: 1, partial: false });
		// The newest mail arrived after the time asked for, on a day IMAP still finds.
		const early = await find({ before: "2026-11-10T11:30:00Z" }, 1);
		expect(early.mails.map((mail) => mail.subject)).toEqual(["Lunch on Friday"]);
		expect(early.total).toBe(2);
		expect(await find({ operator: "AND", conditions: [{ hasAttachment: true }, { inMailbox: "Work" }] }, 1)).toEqual({ mails: [], total: 0, partial: false });
	});

	test("a mail put into a folder late keeps its place by its date", async () => {
		// Imported mail gets the folder's newest numbers and keeps its old dates.
		await friend.add("INBOX", { from: ME, to: FRIEND, subject: "This week", text: "new", at: "2026-11-12T09:00:00Z" });
		await friend.add("INBOX", { from: ME, to: FRIEND, subject: "Last year", text: "old", at: "2025-03-01T09:00:00Z" });
		await friend.add("INBOX", { from: ME, to: FRIEND, subject: "Long ago", text: "older", at: "2024-03-01T09:00:00Z" });
		const theirs = imapServer(loginOf(FRIEND));
		try {
			const page = async (position: number) => (await theirs.search({ filter: { inMailbox: "INBOX" }, limit: 1, position, withHeaders: false })).mails.map((mail) => mail.subject);
			expect(await page(0)).toEqual(["This week"]);
			expect(await page(1)).toEqual(["Last year"]);
			expect(await page(2)).toEqual(["Long ago"]);
		} finally {
			await theirs.close();
		}
	});

	test("a found mail carries who, when, its marks and the first words of its text", async () => {
		const order = await one("Your order");
		expect(order).toMatchObject({ from: [{ name: "Shop", email: "no-reply@shop.example" }], to: [{ name: null, email: ME }], receivedAt: "2026-11-10T23:50:00Z", hasAttachment: false });
		expect(order.keywords).toEqual({});
		// The words of an HTML mail, without its styles.
		expect(order.preview).toBe("Your sign-in code is 482913. Çok teşekkürler!");
		expect(order.threadId).toBe(order.id);
		const invoice = await one("Invoice für März");
		expect(invoice).toMatchObject({ keywords: { $seen: true }, hasAttachment: true, preview: "The invoice is attached. Grüße", cc: [{ name: null, email: "team@work.example" }] });
		expect(invoice.messageId).toHaveLength(1);
		const withHeaders = (await server.heads([invoice.id], true))[0];
		expect(withHeaders?.headers?.map((header) => header.name)).toContain("Subject");
		expect(await server.threadMailIds(invoice.threadId)).toEqual([invoice.id]);
	});

	test("a whole mail has its text and its files, and a file's bytes can be read", async () => {
		const invoice = await one("Invoice für März");
		const [whole] = await server.fulls([invoice.id], false);
		const part = whole?.textBody[0];
		expect(part?.type).toBe("text/plain");
		const body = whole?.bodyValues[part?.partId ?? ""];
		expect(body?.value.trim()).toBe("The invoice is attached. Grüße");
		expect(body?.isTruncated).toBe(false);
		expect(whole?.attachments.map((file) => [file.name, file.type])).toEqual([["rechnung-märz.txt", "text/plain"], ["data.bin", "application/octet-stream"]]);
		const [notes, data] = whole?.attachments ?? [];
		expect((await (await server.download(notes?.blobId ?? "", "notes", "text/plain")).text()).trim()).toBe("total: 42 EUR");
		expect([...new Uint8Array(await (await server.download(data?.blobId ?? "", "data", "application/octet-stream")).arrayBuffer())]).toEqual([1, 2, 3, 4, 5]);
		for (const gone of ["garbage", `${stale(invoice.id)}:2`]) await expect(server.download(gone, "none", "text/plain")).rejects.toMatchObject({ fault: "method", type: "notFound" });
		const [html] = await server.fulls([(await one("Your order")).id], false);
		expect(html?.textBody[0]?.type).toBe("text/html");
		expect(html?.preview).toBe("Your sign-in code is 482913. Çok teşekkürler!");
	});

	test("an id of another folder state, or no id at all, finds nothing", async () => {
		const invoice = await one("Invoice für März");
		expect(await server.heads([stale(invoice.id), "garbage", invoice.id], false)).toHaveLength(1);
		expect(await server.fulls([stale(invoice.id)], false)).toEqual([]);
		expect(await server.threadMailIds("garbage")).toEqual([]);
	});

	/** A look on its own connection, as each piece of work has one. */
	const news = async (cursor: string | null, max: number) => {
		const fresh = imapServer(loginOf(ME));
		try {
			const came = await fresh.news("Junk", cursor, max);
			return { ...came, subjects: (await fresh.heads(came.ids, false)).map((mail) => mail.subject) };
		} finally {
			await fresh.close();
		}
	};

	// Last: it adds mail the tests above do not count.
	test("news names what came into a folder since a cursor, oldest first, a page at a time", async () => {
		const start = await news(null, 10);
		expect(start).toMatchObject({ ids: [], more: false, lost: false });
		expect((await news(start.cursor, 10)).ids).toEqual([]);
		await box.add("Junk", { from: FRIEND, to: ME, subject: "First new", at: "2026-11-12T10:00:00Z" });
		await box.add("Junk", { from: FRIEND, to: ME, subject: "Second new", at: "2026-11-12T11:00:00Z" });
		const one = await news(start.cursor, 1);
		expect(one).toMatchObject({ subjects: ["First new"], more: true, lost: false });
		const two = await news(one.cursor, 10);
		expect(two).toMatchObject({ subjects: ["Second new"], more: false });
		expect((await news(two.cursor, 10)).ids).toEqual([]);
		const [validity, next] = start.cursor.split(".");
		expect(await news(`${BigInt(validity ?? 0) + 1n}.${next}`, 10)).toMatchObject({ ids: [], lost: true });
	});
});
