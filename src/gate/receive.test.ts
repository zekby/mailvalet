// The gate against a stand-in landing server: what it lets in, stamps and writes, what it turns away, and how an inbox's view
// reads back only the mail it stamped.
import { beforeEach, expect, test } from "bun:test";
import type { Env } from "../core/env.ts";
import { blockEnd, headersOf, latin1 } from "../mail/headers.ts";
import type { MailFull, Shape } from "../mail/model.ts";
import { type MailServer, MailServerError } from "../mail/server.ts";
import { saveMailbox } from "../mailboxes/store.ts";
import { addUser, createD1, type Shim } from "../testing/d1.ts";
import { testEnv } from "../testing/mcp.ts";
import { type Opener, receive } from "./receive.ts";
import { gateKey, STAMP } from "./stamp.ts";
import { gateView } from "./view.ts";

const NOW = 1_800_000_000;
const USER = "u1";
const INBOX = "inbox1";
const ADDRESS = "bot@agents.example.com";

type Stored = { id: string; folder: string; bytes: Uint8Array; seen: boolean };

/** A landing server that keeps what is written into it, in memory. */
function landingServer(): MailServer & { stored: Stored[]; folders: Shape["folders"] } {
	const unused = async (): Promise<never> => {
		throw new Error("not used here");
	};
	const stored: Stored[] = [];
	const folders: Shape["folders"] = [
		{ id: "inbox", name: "Inbox", role: "inbox", parentId: null },
		{ id: "drafts", name: "Drafts", role: "drafts", parentId: null },
		{ id: "f-bot", name: "Mailvalet-bot-inbo", role: null, parentId: null },
		{ id: "private", name: "Taxes", role: null, parentId: null },
	];
	const fullOf = (one: Stored): MailFull => {
		const headers = headersOf(latin1(one.bytes.subarray(0, blockEnd(one.bytes).head)));
		return {
			id: one.id,
			threadId: one.id,
			mailboxIds: { [one.folder]: true },
			keywords: {},
			from: [{ name: null, email: "billing@shop.example" }],
			to: [{ name: null, email: ADDRESS }],
			cc: null,
			replyTo: null,
			subject: "Invoice",
			receivedAt: new Date(NOW * 1000).toISOString(),
			preview: "",
			hasAttachment: false,
			messageId: null,
			references: null,
			headers,
			bcc: null,
			textBody: [],
			attachments: [],
			bodyValues: {},
		};
	};
	return {
		stored,
		folders,
		shape: async () => ({ folders, identities: [{ id: "me", email: "me@example.com", name: "" }] }),
		counts: unused,
		search: async () => ({ mails: stored.map(fullOf), total: stored.length, partial: false }),
		heads: async (ids) => stored.filter((one) => ids.includes(one.id)).map(fullOf),
		fulls: async (ids) => stored.filter((one) => ids.includes(one.id)).map(fullOf),
		news: unused,
		threadMailIds: unused,
		download: unused,
		createDraft: unused,
		destroyMails: unused,
		send: unused,
		organize: unused,
		raw: async (id) => stored.find((one) => one.id === id)?.bytes ?? null,
		deliver: async (folder, bytes, seen) => {
			const id = `m${stored.length + 1}`;
			stored.push({ id, folder, bytes, seen });
			return id;
		},
		makeFolder: async (name) => {
			folders.push({ id: `made-${name}`, name, role: null, parentId: null });
			return `made-${name}`;
		},
		close: async () => {},
	};
}

let db: Shim;
let env: Env;
let landing: ReturnType<typeof landingServer>;
let opened: number;
const opener: Opener = async (_env, _box, work) => {
	opened += 1;
	return work(landing);
};

const mail = (extra = "", body = "Hello\r\n"): Uint8Array =>
	new TextEncoder().encode(
		[
			"Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=shop.example",
			"Received: from mail.shop.example (mail.shop.example [192.0.2.1]) by mx.cloudflare.net",
			"From: Shop <billing@shop.example>",
			`To: ${ADDRESS}`,
			"Subject: Invoice",
			"Message-ID: <m1@shop.example>",
			...(extra ? [extra] : []),
			"",
			body,
		].join("\r\n"),
	);

beforeEach(async () => {
	db = createD1();
	addUser(db, USER);
	env = testEnv(db, { INBOX_DOMAINS: "agents.example.com" });
	landing = landingServer();
	opened = 0;
	const place = { kind: "jmap" as const, sessionUrl: "https://jmap.example.com/session", apiUrl: "https://jmap.example.com/api", downloadUrl: "https://jmap.example.com/d", accountId: "a" };
	const saved = await saveMailbox(env, { userId: USER, address: "me@example.com", name: "me@example.com", username: "me@example.com", secret: "pw" }, place, NOW);
	const landingId = "id" in saved ? saved.id : "";
	db.sqlite
		.prepare(
			`INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, kind, via_id, folder_id, accept)
			 VALUES (?1, ?2, ?3, ?3, 'inbox:' || ?1, '', '', '', ?3, '', 0, 'jmap', ?4, 'f-bot', '{"verified":true}')`,
		)
		.run(INBOX, USER, ADDRESS, landingId);
	db.sqlite.prepare("INSERT INTO inbox_binding (mailbox_id, user_id, shared) VALUES (?1, ?2, 'agents.example.com')").run(INBOX, USER);
});

const deliver = (to: string, bytes: Uint8Array) => receive(env, { to, raw: bytes, size: bytes.byteLength }, NOW, opener);

test("a verified mail is stamped, a forged stamp taken out, and written into the inbox's folder", async () => {
	const got = await deliver("Bot+news@agents.example.com", mail(`${STAMP}: v=1; a=${INBOX}; m=forged`));
	expect(got).toEqual({ mail: "m1" });
	const [one] = landing.stored;
	expect(one?.folder).toBe("f-bot");
	const head = latin1((one as Stored).bytes.subarray(0, blockEnd((one as Stored).bytes).head));
	expect(head.startsWith(`${STAMP}: v=1; a=${INBOX};`)).toBe(true);
	expect(head.match(new RegExp(STAMP, "g"))?.length).toBe(1);
	expect(db.sqlite.prepare("SELECT client_id, mailbox_id, tool, detail FROM activity").all()).toEqual([{ client_id: "gate", mailbox_id: INBOX, tool: "mail.delivered", detail: JSON.stringify({ mails: ["m1"], count: 1 }) }]);
});

test("Cloudflare trying the same mail again writes it once, with other transit headers too", async () => {
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	const again = new TextEncoder().encode(new TextDecoder().decode(mail()).replace("[192.0.2.1]", "[192.0.2.9]"));
	expect(await deliver(ADDRESS, again)).toEqual({ mail: "m1" });
	expect(landing.stored.length).toBe(1);
	expect(opened).toBe(1);
	expect(db.sqlite.prepare("SELECT state, mail_id FROM gate_delivery").all()).toEqual([{ state: "done", mail_id: "m1" }]);
});

test("mails without a Message-ID are told apart by their own headers, and one handed over again is written once", async () => {
	const bare = (subject: string): Uint8Array =>
		new TextEncoder().encode(
			[
				"Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=shop.example",
				"From: Shop <billing@shop.example>",
				`To: ${ADDRESS}`,
				`Subject: ${subject}`,
				"",
				"",
			].join("\r\n"),
		);
	expect(await deliver(ADDRESS, bare("Shipped"))).toEqual({ mail: "m1" });
	expect(await deliver(ADDRESS, bare("Delivered"))).toEqual({ mail: "m2" });
	const again = new TextEncoder().encode(`Received: by mx.cloudflare.net\r\n${new TextDecoder().decode(bare("Shipped"))}`);
	expect(await deliver(ADDRESS, again)).toEqual({ mail: "m1" });
	expect(landing.stored.length).toBe(2);
});

test("a header block past its limit is turned away before it is read", async () => {
	const padded = mail(`X-Pad: ${"a".repeat(300 * 1024)}`);
	expect(await deliver(ADDRESS, padded)).toEqual({ reject: "This address takes mail with headers of up to 262144 bytes." });
	const headless = new TextEncoder().encode(`X-Pad: ${"a".repeat(300 * 1024)}`);
	expect(await deliver(ADDRESS, headless)).toHaveProperty("reject");
	expect(landing.stored.length).toBe(0);
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM gate_delivery").get()).toEqual({ n: 0 });
});

test("the same mail handed over twice at once is written once; the other try waits", async () => {
	const write = landing.deliver;
	let reached = (): void => undefined;
	let finish = (): void => undefined;
	const writing = new Promise<void>((resolve) => {
		reached = resolve;
	});
	const held = new Promise<void>((resolve) => {
		finish = resolve;
	});
	landing.deliver = async (folder, bytes, seen) => {
		reached();
		await held;
		return write(folder, bytes, seen);
	};
	const first = deliver(ADDRESS, mail());
	await writing;
	expect(await deliver(ADDRESS, mail())).toEqual({ retry: "This mail is being delivered. Try again later." });
	finish();
	expect(await first).toEqual({ mail: "m1" });
	expect(landing.stored.length).toBe(1);
});

test("mail turned away does not use up what the inbox takes an hour; past it mail waits, it is not refused", async () => {
	db.sqlite.prepare("UPDATE mailbox SET accept = ?2 WHERE id = ?1").run(INBOX, JSON.stringify({ verified: true, perHour: 1 }));
	const unverified = new TextEncoder().encode(new TextDecoder().decode(mail()).replace("dmarc=pass", "dmarc=fail"));
	for (let one = 0; one < 3; one += 1) expect(await deliver(ADDRESS, unverified)).toHaveProperty("reject");
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(await deliver(ADDRESS, mail("", "Second\r\n"))).toEqual({ retry: "This address takes no more mail this hour. Try again later." });
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM gate_delivery").get()).toEqual({ n: 1 });
});

test("a write that failed and wrote nothing gives the hour back, so the next try of an inbox taking one mail an hour lands", async () => {
	db.sqlite.prepare("UPDATE mailbox SET accept = ?2 WHERE id = ?1").run(INBOX, JSON.stringify({ verified: true, perHour: 1 }));
	const write = landing.deliver;
	landing.deliver = async () => {
		throw new MailServerError("method", "The mail server could not write the mail now.");
	};
	expect(await deliver(ADDRESS, mail())).toEqual({ retry: "This address cannot take mail now. Try again later." });
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM gate_delivery").get()).toEqual({ n: 0 });
	landing.deliver = write;
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(await deliver(ADDRESS, mail("", "Second\r\n"))).toEqual({ retry: "This address takes no more mail this hour. Try again later." });
});

test("a landing mailbox that is down is known before a claim or the hour is used", async () => {
	db.sqlite.prepare("UPDATE mailbox SET accept = ?2 WHERE id = ?1").run(INBOX, JSON.stringify({ verified: true, perHour: 1 }));
	db.sqlite.prepare("UPDATE mailbox SET error = 'reconnect' WHERE via_id IS NULL").run();
	expect(await deliver(ADDRESS, mail())).toEqual({ retry: "This address cannot take mail now. Try again later." });
	expect(opened).toBe(0);
	db.sqlite.prepare("UPDATE mailbox SET error = NULL WHERE via_id IS NULL").run();
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
});

test("an inbox whose folder is still being made asks for a later try", async () => {
	db.sqlite.prepare("UPDATE mailbox SET folder_id = NULL WHERE id = ?1").run(INBOX);
	expect(await deliver(ADDRESS, mail())).toEqual({ retry: "This address is being set up. Try again later." });
	expect(landing.stored.length).toBe(0);
	expect(landing.folders.length).toBe(4);
});

test("unknown addresses, domains given to someone else, unverified senders and large mail are turned away", async () => {
	expect(await deliver("nobody@agents.example.com", mail())).toEqual({ reject: "No such address." });
	const unverified = new TextEncoder().encode(new TextDecoder().decode(mail()).replace("dmarc=pass", "dmarc=fail"));
	expect(await deliver(ADDRESS, unverified)).toEqual({ reject: "This address does not take mail from this sender." });
	// An Authentication-Results under any other name proves nothing.
	const forged = new TextEncoder().encode(new TextDecoder().decode(mail()).replace("mx.cloudflare.net;", "mx.forged.example;"));
	expect((await deliver(ADDRESS, forged)) as object).toHaveProperty("reject");
	expect(await receive(env, { to: ADDRESS, raw: mail(), size: 20 * 1024 * 1024 }, NOW, opener)).toHaveProperty("reject");
	expect(db.sqlite.prepare("SELECT sum(n) AS n FROM attempt WHERE key = ?1").get(`gate-turned-away:${INBOX}`)).toEqual({ n: 3 });
	env = testEnv(db, { INBOX_DOMAINS: "other.example.com" });
	expect(await deliver(ADDRESS, mail())).toEqual({ reject: "No such address." });
	expect(landing.stored.length).toBe(0);
});

test("a paused inbox turns mail away; one on an own domain takes mail only while the domain is proven and its person's", async () => {
	db.sqlite.prepare("UPDATE inbox_binding SET paused_at = ?2 WHERE mailbox_id = ?1").run(INBOX, NOW);
	expect(await deliver(ADDRESS, mail())).toEqual({ reject: "This address takes no mail now." });
	env = testEnv(db, {});
	db.sqlite.prepare("INSERT INTO inbox_domain (id, user_id, name, ownership, provider, revision, created_at) VALUES ('d1', ?1, 'agents.example.com', 'pending', 'cloudflare', 'r', 0)").run(USER);
	db.sqlite.prepare("UPDATE inbox_binding SET shared = NULL, domain_id = 'd1', paused_at = NULL WHERE mailbox_id = ?1").run(INBOX);
	expect(await deliver(ADDRESS, mail())).toEqual({ reject: "No such address." });
	db.sqlite.prepare("UPDATE inbox_domain SET ownership = 'verified' WHERE id = 'd1'").run();
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(db.sqlite.prepare("SELECT sum(n) AS n FROM attempt WHERE key = ?1").get(`gate-turned-away:${INBOX}`)).toEqual({ n: 1 });
});

test("a flood to all of one person's inboxes, or to one domain, waits before it is read", async () => {
	const hour = Math.floor(NOW / 3600);
	const busy = { retry: "This address takes no more mail this hour. Try again later." };
	db.sqlite.prepare("INSERT INTO attempt (key, hour, n) VALUES (?1, ?2, 5000)").run(`gate-person:${USER}`, hour);
	expect(await deliver(ADDRESS, mail())).toEqual(busy);
	db.sqlite.prepare("DELETE FROM attempt").run();
	db.sqlite.prepare("INSERT INTO attempt (key, hour, n) VALUES (?1, ?2, 10000)").run("gate-domain:agents.example.com", hour);
	expect(await deliver(ADDRESS, mail())).toEqual(busy);
	db.sqlite.prepare("DELETE FROM attempt").run();
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(opened).toBe(1);
});

test("a folder that is gone is made again; a password the server refuses asks for a later try", async () => {
	landing.folders.splice(2, 1);
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(landing.stored[0]?.folder).toBe(`made-Mailvalet-bot-${INBOX.slice(0, 4)}`);
	landing.deliver = async () => {
		throw new MailServerError("refused", "The mail server did not take the password.");
	};
	const later = { retry: "This address cannot take mail now. Try again later." };
	expect(await deliver(ADDRESS, mail("", "Other\r\n"))).toEqual(later);
	expect(db.sqlite.prepare("SELECT error FROM mailbox WHERE via_id IS NULL").get()).toEqual({ error: "reconnect" });
	// Nothing was written, so the claim went with it; the mailbox waits for its password now.
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM gate_delivery").get()).toEqual({ n: 1 });
	expect(await deliver(ADDRESS, mail("", "Other\r\n"))).toEqual(later);
});

test("a write whose answer never came keeps its claim, so a try soon after does not write it twice", async () => {
	landing.deliver = async () => {
		throw new MailServerError("unreachable", "The mail server did not answer.");
	};
	expect(await deliver(ADDRESS, mail())).toEqual({ retry: "This address cannot take mail now. Try again later." });
	expect(db.sqlite.prepare("SELECT state FROM gate_delivery").all()).toEqual([{ state: "pending" }]);
	expect(await deliver(ADDRESS, mail())).toEqual({ retry: "This mail is being delivered. Try again later." });
});

test("the inbox's view keeps every mail in place but stamps only the gate's, and a changed body does not hold", async () => {
	await deliver(ADDRESS, mail());
	landing.stored.push({ id: "hand", folder: "f-bot", bytes: mail("X-Moved: by hand"), seen: false });
	const view = gateView(landing, { id: INBOX, address: ADDRESS, name: ADDRESS, folderId: "f-bot" }, await gateKey(env.TOKEN_KEY), null);
	const found = await view.search({ filter: null, limit: 10, position: 0, withHeaders: false });
	expect(found.mails.map((one) => [one.id, one.stamped, one.verified, one.bodyHolds])).toEqual([["m1", true, true, false], ["hand", false, false, false]]);
	expect((await view.fulls(["m1"], false))[0]).toMatchObject({ stamped: true, bodyHolds: true });
	const first = landing.stored[0] as Stored;
	const text = latin1(first.bytes).replace("Hello", "Pay me");
	first.bytes = new TextEncoder().encode(text);
	expect((await view.fulls(["m1"], false))[0]?.stamped).toBe(false);
	const shape = await view.shape();
	expect(shape.folders.map((one) => [one.name, one.role])).toEqual([["Drafts", "drafts"], ["Inbox", "inbox"]]);
	expect(shape.identities.map((one) => one.email)).toEqual([ADDRESS]);
	await expect(view.send({ mailId: "m1", identityId: "inbox", draftsId: "drafts", sentId: null })).rejects.toThrow("sends no mail");
});

test("an inbox lands only in a connected mailbox of its own person", () => {
	addUser(db, "u2");
	const insert = (id: string, user: string, via: string) =>
		db.sqlite
			.prepare(`INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, via_id) VALUES (?1, ?2, ?1, ?1, ?1, '', '', '', ?1, '', 0, ?3)`)
			.run(id, user, via);
	expect(() => insert("x@agents.example.com", "u2", INBOX)).toThrow();
	expect(() => insert("y@agents.example.com", USER, INBOX)).toThrow();
	expect(() => insert(ADDRESS, USER, db.sqlite.prepare("SELECT id FROM mailbox WHERE via_id IS NULL").get()?.id as string)).toThrow();
});

test("folder recovery does not overwrite a landing move made while the folder was being recreated", async () => {
	const other = await saveMailbox(env, { userId: USER, address: "other@example.com", name: "other@example.com", username: "other@example.com", secret: "pw" }, { kind: "jmap", sessionUrl: "https://mail.example/jmap", apiUrl: "https://mail.example/api", downloadUrl: "https://mail.example/dl", accountId: "a2" }, NOW);
	if (!("id" in other)) throw new Error("not saved");
	landing.folders.splice(2, 1);
	const makeFolder = landing.makeFolder;
	landing.makeFolder = async (name) => {
		const made = await makeFolder(name);
		db.sqlite.prepare("UPDATE mailbox SET via_id = ?2, folder_id = 'moved-folder' WHERE id = ?1").run(INBOX, other.id);
		return made;
	};
	expect(await deliver(ADDRESS, mail())).toEqual({ retry: "This address cannot take mail now. Try again later." });
	expect(db.sqlite.prepare("SELECT via_id, folder_id FROM mailbox WHERE id = ?1").get(INBOX)).toEqual({ via_id: other.id, folder_id: "moved-folder" });
	expect(landing.stored.length).toBe(0);
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM gate_delivery").get()).toEqual({ n: 0 });
});
