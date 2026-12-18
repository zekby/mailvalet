import { expect, test } from "bun:test";
import type { Mail } from "../mail/send.ts";
import { NOW, rig } from "../testing/mcp.ts";
import { needsReconnect } from "./reconnect.ts";

type Held = { serverId: string; authRevision: string; secretEnc: string };
const heldOf = (db: D1Database, id: string) => db.prepare("SELECT server_id AS serverId, auth_revision AS authRevision, secret_enc AS secretEnc FROM mailbox_seen WHERE id = ?1").bind(id).first<Held>();

test("the person is told once by email when a mail server stops taking a mailbox's password", async () => {
	const r = await rig("read");
	const sent: Mail[] = [];
	const send = async (mail: Mail): Promise<void> => {
		sent.push(mail);
	};
	const box = (await heldOf(r.env.DB, r.mailbox)) ?? { serverId: r.mailbox, authRevision: "", secretEnc: "" };
	await needsReconnect(r.env, box, NOW, send);
	await needsReconnect(r.env, box, NOW, send);
	expect(sent).toHaveLength(1);
	expect(sent[0]).toMatchObject({ to: "u1@example.com", subject: "A mailbox needs connecting again" });
	expect(sent[0]?.text).toContain("me@example.com");
	expect(sent[0]?.text).toContain("https://mailvalet.test/panel/mailboxes");
	expect((await r.call("search_mail", { mailbox: r.mailbox })).error).toContain("connect this mailbox again");
});

test("a refusal met by a connection the person has since replaced marks nothing", async () => {
	const r = await rig("read");
	const sent: Mail[] = [];
	const send = async (mail: Mail): Promise<void> => {
		sent.push(mail);
	};
	const held = (await heldOf(r.env.DB, r.mailbox)) ?? { serverId: r.mailbox, authRevision: "", secretEnc: "" };
	await needsReconnect(r.env, { ...held, authRevision: "an-older-connection" }, NOW, send);
	expect(sent).toHaveLength(0);
	expect((await r.env.DB.prepare("SELECT error FROM mailbox WHERE id = ?1").bind(r.mailbox).first<string | null>("error")) ?? null).toBeNull();
});
