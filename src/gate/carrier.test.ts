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
	const out = { send: async (message: unknown) => void sent.push(message) } as unknown as SendEmail;
	const env = testEnv(db, { INBOX_DOMAINS: "shared.example.net", MAIL_OUT: out });
	const shared = carrierOf(env, { id: "i1", address: "bot@shared.example.net" });
	if (!shared) throw new Error("no carrier");
	await expect(shared.send(serverWith(["a@shop.example", "b@shop.example"]), OUT)).rejects.toThrow("goes to one recipient");
	expect(await shared.send(serverWith(["a@shop.example"]), OUT)).toEqual({ refused: [] });
	expect(sent).toHaveLength(1);
	const now = Math.floor(Date.now() / 1000);
	const slot = db.sqlite.prepare("INSERT INTO send_slot (id, user_id, client_id, mailbox_id, email_id, state, at) VALUES (?1, 'u1', 'agent', 'i1', 'e', 'sent', ?2)");
	for (let one = 0; one < 21; one += 1) slot.run(`s${one}`, now);
	await expect(shared.send(serverWith(["a@shop.example"]), OUT)).rejects.toThrow("20 recipients");
	const own = carrierOf(env, { id: "i2", address: "bot@agents.example.com" });
	const many = Array.from({ length: 11 }, (_, one) => `p${one}@shop.example`);
	await expect(own?.send(serverWith(many), OUT)).rejects.toThrow("at most 10 recipients");
	expect(await own?.send(serverWith(many.slice(1)), OUT)).toEqual({ refused: [] });
	expect(carrierOf({ ...env, INBOX_SENDING: "off" }, { id: "i1", address: "bot@shared.example.net" })).toBeNull();
});
