// Changing a mailbox over IMAP and sending over SMTP against a real server (src/testing/imap.ts): the writing half of the mail
// server contract.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Filter } from "../mail/model.ts";
import type { MailServer } from "../mail/server.ts";
import { emptyMailbox, FRIEND, live, loginOf, ME, START_MS, seedInbox, stale, type TestMailbox } from "../testing/imap.ts";
import { checkReading, checkSending, imapServer } from "./server.ts";
import { post } from "./smtp.ts";

live("changing a mailbox over IMAP and sending over SMTP", () => {
	let box: TestMailbox;
	let friend: TestMailbox;
	let server: MailServer;
	const find = async (filter: Filter) => server.search({ filter, limit: 10, position: 0, withHeaders: false });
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

	test("a whole mail is read up to its limit, and refused past it", async () => {
		const invoice = await one("Invoice für März");
		const size = (await server.raw(invoice.id, 1_000_000))?.byteLength ?? 0;
		expect(size).toBeGreaterThan(100);
		expect((await server.raw(invoice.id, size))?.byteLength).toBe(size);
		await expect(server.raw(invoice.id, size - 1)).rejects.toMatchObject({ fault: "method", type: "tooLarge" });
	});

	test("a draft is written into Drafts, sent as it is, kept in Sent, and its Bcc line stays home", async () => {
		const invoice = await one("Invoice für März");
		const [whole] = await server.fulls([invoice.id], false);
		const draft = await server.createDraft({
			draftsId: "Drafts",
			from: { name: "Me", email: ME },
			to: [{ name: null, email: FRIEND }],
			cc: [],
			bcc: [{ name: null, email: ME }],
			subject: "Fwd: Invoice für März",
			text: "Here it is.",
			html: "<p>Here it is.</p>",
			inReplyTo: invoice.messageId,
			references: invoice.messageId,
			attachments: (whole?.attachments ?? []).map((file) => ({ blobId: file.blobId, type: file.type, name: file.name })),
		});
		const [written] = await server.fulls([draft], false);
		expect(written).toMatchObject({ mailboxIds: { Drafts: true }, keywords: { $draft: true, $seen: true }, from: [{ name: "Me", email: ME }], to: [{ name: null, email: FRIEND }], bcc: [{ name: null, email: ME }], references: invoice.messageId });
		expect(written?.attachments.map((file) => file.name)).toEqual(["rechnung-märz.txt", "data.bin"]);

		// The server took every recipient.
		expect(await server.send({ mailId: draft, identityId: ME, draftsId: "Drafts", sentId: "Sent" })).toEqual({ refused: [] });
		expect(await server.heads([draft], false)).toEqual([]);
		expect(await box.subjects("Sent")).toEqual(["Fwd: Invoice für März"]);
		expect(await friend.subjects("INBOX")).toEqual(["Fwd: Invoice für März"]);
		// The copy that came back by Bcc names no Bcc; the one in Sent does.
		const back = await find({ operator: "AND", conditions: [{ inMailbox: "INBOX" }, { subject: "Fwd: Invoice" }] });
		expect(back.mails).toHaveLength(1);
		const [arrived] = await server.fulls(back.mails.map((mail) => mail.id), true);
		expect(arrived?.headers?.map((header) => header.name.toLowerCase())).toContain("subject");
		expect(arrived?.headers?.some((header) => header.name.toLowerCase() === "bcc")).toBe(false);
		const [kept] = await server.fulls((await find({ inMailbox: "Sent" })).mails.map((mail) => mail.id), true);
		expect(kept?.bcc).toEqual([{ name: null, email: ME }]);
		expect(kept?.keywords.$draft).toBeUndefined();
		await expect(server.send({ mailId: draft, identityId: ME, draftsId: "Drafts", sentId: "Sent" })).rejects.toMatchObject({ fault: "method", type: "notFound" });
	});

	test("mail is marked and moved, a moved mail gets a new id, and a draft can be removed", async () => {
		const lunch = await one("Lunch on Friday");
		expect(await server.organize([lunch], "read", null)).toEqual({ failed: [], renamed: {} });
		expect((await server.heads([lunch.id], false))[0]?.keywords).toEqual({ $seen: true });
		const moved = await server.organize([lunch], "flagged", { to: "Work", visible: null });
		const now = moved.renamed[lunch.id];
		expect(moved.failed).toEqual([]);
		expect(now).toBeString();
		expect(await server.heads([lunch.id], false)).toEqual([]);
		expect((await server.heads([now ?? ""], false))[0]).toMatchObject({ mailboxIds: { Work: true }, keywords: { $seen: true, $flagged: true } });
		// Moving a mail to where it is changes nothing.
		expect(await server.organize(await server.heads([now ?? ""], false), null, { to: "Work", visible: null })).toEqual({ failed: [], renamed: {} });
		const old = { ...lunch, id: stale(now ?? "") };
		expect(await server.organize([old], "unread", null)).toEqual({ failed: [old.id], renamed: {} });

		const draft = await server.createDraft({ draftsId: "Drafts", from: { name: null, email: ME }, to: [{ name: null, email: FRIEND }], cc: [], bcc: [], subject: "Never sent", text: "x", html: "<p>x</p>", inReplyTo: null, references: null, attachments: [] });
		await server.destroyMails([draft]);
		expect(await box.subjects("Drafts")).toEqual([]);
	});

	test("both TLS listeners require the configured test CA", async () => {
		const login = loginOf(ME);
		if (!login.ca) return;
		await expect(checkReading({ ...login, ca: undefined })).rejects.toThrow();
		await expect(checkSending({ ...login, ca: undefined })).rejects.toThrow();
	});

	test("a wrong password is refused where mail is read and where it is sent", async () => {
		await expect(checkReading(loginOf(ME, "wrong"))).rejects.toMatchObject({ fault: "refused" });
		await expect(checkSending(loginOf(ME, "wrong"))).rejects.toMatchObject({ fault: "refused" });
		await checkReading(loginOf(ME));
		await checkSending(loginOf(ME));
		await expect(checkReading({ ...loginOf(ME), port: 1 })).rejects.toMatchObject({ fault: "unreachable" });
	});

	test("a mail Mailvalet writes itself leaves over the same SMTP line", async () => {
		await post(loginOf(ME), { from: { name: "Mailvalet", address: ME }, to: FRIEND, subject: "482913 is your sign-in code", text: "Your sign-in code is 482913.", html: "<p>Your sign-in code is 482913.</p>" });
		expect(await friend.subjects("INBOX")).toContain("482913 is your sign-in code");
	});
});
