// The carrier's sending caps: recipients a mail, and the day's recipients of one person's shared inboxes together.
import { expect, test } from "bun:test";
import type { MailFull } from "../mail/model.ts";
import type { MailServer } from "../mail/server.ts";
import { addUser, createD1 } from "../testing/d1.ts";
import { addMailbox } from "../testing/grants.ts";
import { testEnv } from "../testing/mcp.ts";
import { carrierOf } from "./carrier.ts";

const OUT = { mailId: "d1", identityId: "inbox", draftsId: "drafts", sentId: null };

/** A landing server whose one draft goes to `to`. */
const serverWith = (to: string[]): MailServer =>
	({
		fulls: async () => [{ id: "d1", to: to.map((email) => ({ name: null, email })), cc: null, bcc: null, subject: "Re: Invoice", textBody: [], htmlBody: [], attachments: [], bodyValues: {}, inReplyTo: null, references: null } as unknown as MailFull],
		destroyMails: async () => ({}),
	}) as unknown as MailServer;

test("a shared inbox writes to one recipient a mail and twenty a day with the person's other shared inboxes; an own one to ten", async () => {
	const db = createD1();
	addUser(db, "u1");
	addMailbox(db, "u1", "m1");
	db.sqlite
		.prepare("INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, via_id, folder_id) VALUES ('i1', 'u1', ?1, ?1, 'inbox:i1', '', '', '', ?1, '', 0, 'm1', 'f')")
		.run("bot@shared.example.net");
	db.sqlite.prepare("INSERT INTO inbox_binding (mailbox_id, user_id, shared) VALUES ('i1', 'u1', 'shared.example.net')").run();
	const sent: unknown[] = [];
	let failWith: unknown = null;
	const out = {
		send: async (message: unknown) => {
			if (failWith) throw failWith;
			sent.push(message);
		},
	} as unknown as SendEmail;
	const env = testEnv(db, { INBOX_DOMAINS: "shared.example.net", MAIL_OUT: out });
	const shared = carrierOf(env, { id: "i1", address: "bot@shared.example.net" });
	if (!shared) throw new Error("no carrier");
	await expect(shared.send(serverWith(["a@shop.example", "b@shop.example"]), OUT)).rejects.toThrow("goes to one recipient");
	expect(await shared.send(serverWith(["a@shop.example"]), OUT)).toEqual({ refused: [] });
	expect(sent).toHaveLength(1);
	// A definite refusal releases its shared_send claim; an uncertain failure keeps it.
	failWith = Object.assign(new Error("bad"), { code: "E_VALIDATION_ERROR" });
	await expect(shared.send(serverWith(["a@shop.example"]), OUT)).rejects.toThrow("Cloudflare did not send");
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM shared_send").get()).toEqual({ n: 1 });
	failWith = new Error("timeout");
	await expect(shared.send(serverWith(["a@shop.example"]), OUT)).rejects.toThrow("did not say");
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM shared_send").get()).toEqual({ n: 2 });
	failWith = null;
	const now = Math.floor(Date.now() / 1000);
	const claim = db.sqlite.prepare("INSERT INTO shared_send (id, user_id, at) VALUES (?1, 'u1', ?2)");
	for (let one = 0; one < 18; one += 1) claim.run(`s${one}`, now);
	await expect(shared.send(serverWith(["a@shop.example"]), OUT)).rejects.toThrow("20 recipients");
	// Deleting the inbox and making another shared one does not reset the person's daily cap.
	db.sqlite.prepare("DELETE FROM mailbox WHERE id = 'i1'").run();
	db.sqlite
		.prepare("INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, via_id, folder_id) VALUES ('i3', 'u1', ?1, ?1, 'inbox:i3', '', '', '', ?1, '', 0, 'm1', 'f2')")
		.run("other@shared.example.net");
	db.sqlite.prepare("INSERT INTO inbox_binding (mailbox_id, user_id, shared) VALUES ('i3', 'u1', 'shared.example.net')").run();
	const replacement = carrierOf(env, { id: "i3", address: "other@shared.example.net" });
	await expect(replacement?.send(serverWith(["a@shop.example"]), OUT)).rejects.toThrow("20 recipients");
	const own = carrierOf(env, { id: "i2", address: "bot@agents.example.com" });
	const many = Array.from({ length: 11 }, (_, one) => `p${one}@shop.example`);
	await expect(own?.send(serverWith(many), OUT)).rejects.toThrow("at most 10 recipients");
	expect(await own?.send(serverWith(many.slice(1)), OUT)).toEqual({ refused: [] });
	expect(carrierOf({ ...env, INBOX_SENDING: "off" }, { id: "i3", address: "other@shared.example.net" })).toBeNull();
});
