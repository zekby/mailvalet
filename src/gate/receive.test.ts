// The gate against a stand-in landing server: what it lets in, stamps and writes once, and how an inbox's view reads back only
// the mail it stamped. Limits and failures: receive-limits.test.ts.
import { beforeEach, expect, test } from "bun:test";
import { blockEnd, latin1 } from "../mail/headers.ts";
import { saveMailbox } from "../mailboxes/store.ts";
import { addUser } from "../testing/d1.ts";
import { ADDRESS, countOf, deliverTo, type GateRig, gateMail as mail, gateRig, INBOX, NOW, type Stored, USER } from "../testing/gate.ts";
import { gateKey, STAMP } from "./stamp.ts";
import { gateView } from "./view.ts";

let r: GateRig;
const deliver = (to: string, bytes: Uint8Array) => deliverTo(r, to, bytes);

beforeEach(async () => {
	r = await gateRig();
});

test("a verified mail is stamped, a forged stamp taken out, and written into the inbox's folder", async () => {
	const got = await deliver("Bot+news@agents.example.com", mail(`${STAMP}: v=1; a=${INBOX}; m=forged`));
	expect(got).toEqual({ mail: "m1" });
	const [one] = r.landing.stored;
	expect(one?.folder).toBe("f-bot");
	const head = latin1((one as Stored).bytes.subarray(0, blockEnd((one as Stored).bytes).head));
	expect(head.startsWith(`${STAMP}: v=1; a=${INBOX};`)).toBe(true);
	expect(head.match(new RegExp(STAMP, "g"))?.length).toBe(1);
	expect(r.db.sqlite.prepare("SELECT client_id, mailbox_id, tool, detail FROM activity").all()).toEqual([{ client_id: "gate", mailbox_id: INBOX, tool: "mail.delivered", detail: JSON.stringify({ mails: ["m1"], count: 1 }) }]);
});

test("Cloudflare trying the same mail again writes it once, with other transit headers too", async () => {
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	expect(await deliver(ADDRESS, mail())).toEqual({ mail: "m1" });
	const again = new TextEncoder().encode(new TextDecoder().decode(mail()).replace("[192.0.2.1]", "[192.0.2.9]"));
	expect(await deliver(ADDRESS, again)).toEqual({ mail: "m1" });
	expect(r.landing.stored.length).toBe(1);
	expect(r.opened()).toBe(1);
	expect(r.db.sqlite.prepare("SELECT state, mail_id FROM gate_delivery").all()).toEqual([{ state: "done", mail_id: "m1" }]);
});

test("mails without a Message-ID are told apart by their own headers, and one handed over again is written once", async () => {
	const bare = (subject: string): Uint8Array =>
		new TextEncoder().encode(["Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=shop.example", "From: Shop <billing@shop.example>", `To: ${ADDRESS}`, `Subject: ${subject}`, "", ""].join("\r\n"));
	expect(await deliver(ADDRESS, bare("Shipped"))).toEqual({ mail: "m1" });
	expect(await deliver(ADDRESS, bare("Delivered"))).toEqual({ mail: "m2" });
	const again = new TextEncoder().encode(`Received: by mx.cloudflare.net\r\n${new TextDecoder().decode(bare("Shipped"))}`);
	expect(await deliver(ADDRESS, again)).toEqual({ mail: "m1" });
	expect(r.landing.stored.length).toBe(2);
});

test("a header block past its limit is turned away before it is read", async () => {
	const padded = mail(`X-Pad: ${"a".repeat(300 * 1024)}`);
	expect(await deliver(ADDRESS, padded)).toEqual({ reject: "This address takes mail with headers of up to 262144 bytes." });
	const headless = new TextEncoder().encode(`X-Pad: ${"a".repeat(300 * 1024)}`);
	expect(await deliver(ADDRESS, headless)).toHaveProperty("reject");
	expect(r.landing.stored.length).toBe(0);
	expect(countOf(r, "SELECT count(*) AS n FROM gate_delivery")).toEqual({ n: 0 });
});

test("the same mail handed over twice at once is written once; the other try waits", async () => {
	const write = r.landing.deliver;
	let reached = (): void => undefined;
	let finish = (): void => undefined;
	const writing = new Promise<void>((resolve) => {
		reached = resolve;
	});
	const held = new Promise<void>((resolve) => {
		finish = resolve;
	});
	r.landing.deliver = async (folder, bytes, seen) => {
		reached();
		await held;
		return write(folder, bytes, seen);
	};
	const first = deliver(ADDRESS, mail());
	await writing;
	expect(await deliver(ADDRESS, mail())).toEqual({ retry: "This mail is being delivered. Try again later." });
	finish();
	expect(await first).toEqual({ mail: "m1" });
	expect(r.landing.stored.length).toBe(1);
});

test("the inbox's view keeps every mail in place but stamps only the gate's, and a changed body does not hold", async () => {
	await deliver(ADDRESS, mail());
	r.landing.stored.push({ id: "hand", folder: "f-bot", bytes: mail("X-Moved: by hand"), seen: false });
	const view = gateView(r.landing, { id: INBOX, address: ADDRESS, name: ADDRESS, folderId: "f-bot" }, await gateKey(r.env.TOKEN_KEY), null);
	const found = await view.search({ filter: null, limit: 10, position: 0, withHeaders: false });
	expect(found.mails.map((one) => [one.id, one.stamped, one.verified, one.bodyHolds])).toEqual([["m1", true, true, false], ["hand", false, false, false]]);
	expect((await view.fulls(["m1"], false))[0]).toMatchObject({ stamped: true, bodyHolds: true });
	const first = r.landing.stored[0] as Stored;
	first.bytes = new TextEncoder().encode(latin1(first.bytes).replace("Hello", "Pay me"));
	expect((await view.fulls(["m1"], false))[0]?.stamped).toBe(false);
	const shape = await view.shape();
	expect(shape.folders.map((one) => [one.name, one.role])).toEqual([["Drafts", "drafts"], ["Inbox", "inbox"]]);
	expect(shape.identities.map((one) => one.email)).toEqual([ADDRESS]);
	await expect(view.send({ mailId: "m1", identityId: "inbox", draftsId: "drafts", sentId: null })).rejects.toThrow("sends no mail");
});

test("an inbox lands only in a connected mailbox of its own person", () => {
	addUser(r.db, "u2");
	const insert = (id: string, user: string, via: string) =>
		r.db.sqlite
			.prepare(`INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, via_id) VALUES (?1, ?2, ?1, ?1, ?1, '', '', '', ?1, '', 0, ?3)`)
			.run(id, user, via);
	expect(() => insert("x@agents.example.com", "u2", INBOX)).toThrow();
	expect(() => insert("y@agents.example.com", USER, INBOX)).toThrow();
	expect(() => insert(ADDRESS, USER, r.landingId)).toThrow();
});

test("folder recovery does not overwrite a landing move made while the folder was being recreated", async () => {
	const other = await saveMailbox(r.env, { userId: USER, address: "other@example.com", name: "other@example.com", username: "other@example.com", secret: "pw" }, { kind: "jmap", sessionUrl: "https://mail.example/jmap", apiUrl: "https://mail.example/api", downloadUrl: "https://mail.example/dl", accountId: "a2" }, NOW);
	if (!("id" in other)) throw new Error("not saved");
	r.landing.folders.splice(2, 1);
	const makeFolder = r.landing.makeFolder;
	r.landing.makeFolder = async (name) => {
		const made = await makeFolder(name);
		r.db.sqlite.prepare("UPDATE mailbox SET via_id = ?2, folder_id = 'moved-folder' WHERE id = ?1").run(INBOX, other.id);
		return made;
	};
	expect(await deliver(ADDRESS, mail())).toEqual({ retry: "This address cannot take mail now. Try again later." });
	expect(r.db.sqlite.prepare("SELECT via_id, folder_id FROM mailbox WHERE id = ?1").get(INBOX)).toEqual({ via_id: other.id, folder_id: "moved-folder" });
	expect(r.landing.stored.length).toBe(0);
	expect(countOf(r, "SELECT count(*) AS n FROM gate_delivery")).toEqual({ n: 0 });
});
