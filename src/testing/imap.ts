// GreenMail uses a new certificate in each CI job. Trust its issuer only on these test connections.
import { readFileSync } from "node:fs";
import { describe } from "bun:test";
import { ImapFlow } from "imapflow";
import MailComposer from "nodemailer/lib/mail-composer";
import type { ImapLogin } from "../imap/login.ts";

export const HOST = process.env.MAIL_TEST_HOST ?? "";
const ca = process.env.MAIL_TEST_CA ? readFileSync(process.env.MAIL_TEST_CA, "utf8") : undefined;
export const PASSWORD = "app-password";
/** `describe` for tests that need the server. */
export const live = HOST ? describe : describe.skip;
export const ME = "me@example.com";
export const FRIEND = "friend@example.com";
/** The container may still be starting when the first test file runs. */
export const START_MS = 60_000;
/** The id a mail had before its folder was made again: the same folder and number, another validity. */
export const stale = (id: string): string => id.replace(/\.(\d+)\.(\d+)$/, (_whole: string, validity: string, uid: string) => `.${BigInt(validity) + 1n}.${uid}`);
const IMAPS_PORT = 3993;
const SMTPS_PORT = 3465;
const FOLDERS = ["Drafts", "Sent", "Trash", "Junk", "Work"];
const START_TRIES = 30;

export const loginOf = (address: string, pass = PASSWORD): ImapLogin => ({ host: HOST, port: IMAPS_PORT, smtp: { host: HOST, port: SMTPS_PORT, secure: true }, user: address, secret: { pass }, address, ehlo: "mailvalet.test", ca });

export type Seed = {
	from: string;
	to: string;
	cc?: string;
	subject: string;
	text?: string;
	html?: string;
	files?: { filename: string; content: string | Buffer; contentType: string }[];
	/** Other forms of the body beside text and HTML, such as an invite. */
	alternatives?: { content: string; contentType: string }[];
	at: string;
	seen?: boolean;
	messageId?: string;
	inReplyTo?: string;
	references?: string[];
};

export type TestMailbox = { add: (folder: string, mail: Seed) => Promise<void>; subjects: (folder: string) => Promise<string[]>; close: () => Promise<void> };

async function signedIn(address: string): Promise<ImapFlow> {
	for (let tries = 1; ; tries++) {
		const client = new ImapFlow({ host: HOST, port: IMAPS_PORT, secure: true, auth: { user: address, pass: PASSWORD }, logger: false, ...(ca ? { tls: { ca } } : {}) });
		client.on("error", () => undefined);
		try {
			await client.connect();
			return client;
		} catch (error) {
			// The container may still be starting.
			if (tries === START_TRIES) throw error;
			await new Promise((done) => setTimeout(done, 1000));
		}
	}
}

/** The mailbox of one of the test server's users, emptied, with the usual folders. */
export async function emptyMailbox(address: string): Promise<TestMailbox> {
	const client = await signedIn(address);
	const have = new Set((await client.list()).map((one) => one.path));
	for (const name of FOLDERS) if (!have.has(name)) await client.mailboxCreate(name);
	for (const folder of await client.list()) {
		const lock = await client.getMailboxLock(folder.path);
		try {
			if (client.mailbox !== false && client.mailbox.exists > 0) await client.messageDelete("1:*");
		} finally {
			lock.release();
		}
	}
	return {
		add: async (folder, mail) => {
			const raw = await new MailComposer({
				from: mail.from,
				to: mail.to,
				cc: mail.cc,
				subject: mail.subject,
				text: mail.text,
				html: mail.html,
				attachments: mail.files,
				alternatives: mail.alternatives,
				date: new Date(mail.at),
				...(mail.messageId ? { messageId: mail.messageId } : {}),
				...(mail.inReplyTo ? { inReplyTo: mail.inReplyTo } : {}),
				...(mail.references ? { references: mail.references } : {}),
			}).compile().build();
			await client.append(folder, raw, mail.seen ? ["\\Seen"] : [], new Date(mail.at));
		},
		subjects: async (folder) => {
			const lock = await client.getMailboxLock(folder, { readOnly: true });
			try {
				await client.noop();
				if (client.mailbox === false || client.mailbox.exists === 0) return [];
				return (await client.fetchAll("1:*", { envelope: true })).map((one) => one.envelope?.subject ?? "");
			} finally {
				lock.release();
			}
		},
		close: () => client.logout(),
	};
}

/** The four mails most tests read, put in as they would have arrived: the oldest first in each folder. */
export async function seedInbox(box: TestMailbox): Promise<void> {
	await box.add("INBOX", { from: "Friend <friend@example.com>", to: "me@example.com", subject: "Lunch on Friday", text: "Hi there.\nShall we meet for lunch on Friday?\n", at: "2026-11-10T10:00:00Z" });
	await box.add("INBOX", {
		from: "Boss <boss@work.example>",
		to: "me@example.com",
		cc: "team@work.example",
		subject: "Invoice für März",
		text: "The invoice is attached. Grüße",
		html: "<p>The invoice is attached. Grüße</p>",
		files: [
			{ filename: "rechnung-märz.txt", content: "total: 42 EUR\n", contentType: "text/plain" },
			{ filename: "data.bin", content: Buffer.from([1, 2, 3, 4, 5]), contentType: "application/octet-stream" },
		],
		at: "2026-11-10T12:00:00Z",
		seen: true,
	});
	await box.add("INBOX", {
		from: "Shop <no-reply@shop.example>",
		to: "me@example.com",
		subject: "Your order",
		html: "<html><head><style>p{color:red}</style></head><body><p>Your sign-in code is <b>482913</b>.</p><p>Çok teşekkürler!</p></body></html>",
		at: "2026-11-10T23:50:00Z",
	});
	await box.add("Work", { from: "Boss <boss@work.example>", to: "me@example.com", subject: "Old plan", text: "An old plan.", at: "2026-10-01T12:00:00Z", seen: true });
}
