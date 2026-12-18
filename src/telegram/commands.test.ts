// The commands, and the alerts: what they change, what they ask first, and that they name nothing of any mail.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { isPaused } from "../auth/account.ts";
import { createKeyAgent } from "../auth/agent-keys.ts";
import type { Mail } from "../mail/send.ts";
import { needsReconnect } from "../mailboxes/reconnect.ts";
import { setAccess } from "../manage/access.ts";
import { listAgents, pauseAgents } from "../manage/agents.ts";
import { managed } from "../manage/call.ts";
import { createManager } from "../manage/keys.ts";
import type { Shim } from "../testing/d1.ts";
import { NOW, USER } from "../testing/mcp.ts";
import { telegramRig } from "../testing/telegram.ts";
import { alertSignIn } from "./alerts.ts";
import { SAY } from "./copy.ts";
import { setSwitches } from "./link.ts";

afterEach(() => setSystemTime());

const sessions = (db: Shim) => db.sqlite.prepare(`SELECT count(*) AS n FROM "session"`).get();

test("/pause stops every agent at once; /resume and /lock ask first; /lock ends every browser session", async () => {
	const { r, fake, chat } = await telegramRig();
	await chat.say("/pause");
	expect(await isPaused(r.db, USER)).toBe(true);
	expect(fake.messages.get(fake.last())?.buttons).toEqual(["resume?"]);
	await chat.say("/resume");
	expect(await isPaused(r.db, USER)).toBe(true);
	expect(fake.messages.get(fake.last())?.buttons).toEqual(["resume!", "cancel"]);
	await chat.press(fake.last(), "resume!");
	expect(await isPaused(r.db, USER)).toBe(false);
	expect(fake.messages.get(fake.last())?.text).toBe(SAY.resumed);
	r.db.sqlite.prepare(`INSERT INTO "session" (id, "expiresAt", token, "createdAt", "updatedAt", "userId") VALUES ('s1', 0, 't1', 0, 0, ?)`).run(USER);
	await chat.say("/lock");
	const asked = fake.last();
	expect(sessions(r.db)).toEqual({ n: 1 });
	await chat.press(asked, "cancel");
	expect(fake.messages.get(asked)?.text).toBe(SAY.cancelled);
	expect(sessions(r.db)).toEqual({ n: 1 });
	await chat.say("/lock");
	await chat.press(fake.last(), "lock!");
	expect(sessions(r.db)).toEqual({ n: 0 });
	expect(await isPaused(r.db, USER)).toBe(true);
});

test("/status tells counts and names no mail", async () => {
	const { r, fake, chat } = await telegramRig();
	const draft = String((await r.call("draft_mail", { mailbox: r.mailbox, to: ["ada@there.example"], subject: "Private plans", body: "Hi" })).draft);
	await r.call("send_mail", { mailbox: r.mailbox, draft });
	await chat.say("/status");
	const status = fake.messages.get(fake.last());
	expect(status?.text).toContain("Agents can work");
	expect(status?.text).toContain("Sends waiting for your yes: 1");
	for (const kept of ["Private plans", "ada@there.example", "me@example.com"]) expect(status?.text).not.toContain(kept);
	expect(status?.buttons).toEqual(["pause", "waiting"]);
	await chat.press(fake.last(), "waiting");
	expect(fake.messages.get(fake.last())?.text).toContain("A send waits for your yes");
});

test("a mailbox to connect again is told in the chat, and by email once Alerts are off", async () => {
	const { r, fake } = await telegramRig("read");
	const mails: Mail[] = [];
	const send = async (mail: Mail) => {
		mails.push(mail);
	};
	const box = r.db.sqlite.prepare("SELECT server_id AS serverId, auth_revision AS authRevision, secret_enc AS secretEnc FROM mailbox_seen WHERE id = ?").get(r.mailbox) as { serverId: string; authRevision: string; secretEnc: string };
	await needsReconnect(r.env, box, NOW, send);
	expect(fake.messages.get(fake.last())?.text).toContain("<code>me@example.com</code>");
	expect(mails).toEqual([]);
	await setSwitches(r.db, USER, { alerts: false });
	r.db.sqlite.prepare("UPDATE mailbox SET error = NULL").run();
	await needsReconnect(r.env, box, NOW, send);
	expect(mails).toHaveLength(1);
});

test("a manager's change and a manager's pause are told, the pause with Resume; a look is not", async () => {
	const { r, fake } = await telegramRig();
	const made = await createManager(r.db, USER, { name: "Orchestrator", may: "manage", agentKeys: false, expiresAt: null }, NOW);
	const agent = await createKeyAgent(r.db, USER, "Helper", NOW);
	if (!made || !agent) throw new Error("not made");
	const manager = { id: made.id, userId: USER, may: "manage" as const, agentKeys: false };
	const before = fake.of("sendMessage").length;
	await managed(r.env, manager, NOW, listAgents, {});
	expect(fake.of("sendMessage")).toHaveLength(before);
	await managed(r.env, manager, NOW, setAccess, { agent: agent.clientId, mailbox: r.mailbox, access: "read" });
	expect(fake.messages.get(fake.last())?.text).toContain("<code>Orchestrator</code> ran <code>set_access</code>");
	await managed(r.env, manager, NOW, pauseAgents, {});
	expect(fake.messages.get(fake.last())?.text).toContain("A manager paused every agent");
	expect(fake.messages.get(fake.last())?.buttons).toEqual(["resume?"]);
});

test("a new sign-in is told with Lock, at most ten alerts an hour", async () => {
	const { r, fake } = await telegramRig();
	const before = fake.of("sendMessage").length;
	for (let i = 0; i < 12; i++) await alertSignIn(r.env, USER, NOW);
	expect(fake.of("sendMessage")).toHaveLength(before + 10);
	expect(fake.messages.get(fake.last())?.buttons).toEqual(["lock?"]);
});
