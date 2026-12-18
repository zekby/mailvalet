// Linking a chat, the webhook's walls, and the bot's own setup.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { addUser } from "../testing/d1.ts";
import { NOW, USER } from "../testing/mcp.ts";
import { CHAT, telegramRig } from "../testing/telegram.ts";
import { ensureBot, webhookSecret } from "./bot.ts";
import { SAY } from "./copy.ts";
import { LINK_MINUTES, makeLink, telegramState, useLink } from "./link.ts";

afterEach(() => setSystemTime());

const BOT = { id: 1, is_bot: true, first_name: "Mailvalet" };

test("a link ties one chat, once, within its minutes, and keeps only its hash", async () => {
	const { r } = await telegramRig("ask", { link: false });
	const token = await makeLink(r.db, USER, NOW);
	expect(JSON.stringify(r.db.sqlite.prepare("SELECT * FROM telegram_link").all())).not.toContain(token);
	const tied = await Promise.all([useLink(r.db, token, 1, NOW), useLink(r.db, token, 2, NOW)]);
	expect(tied.filter(Boolean)).toEqual([USER]);
	expect(await useLink(r.db, token, 3, NOW)).toBeNull();
	const late = await makeLink(r.db, USER, NOW);
	expect(await useLink(r.db, late, 3, NOW + LINK_MINUTES * 60)).toBeNull();
	expect(r.db.sqlite.prepare("SELECT chat_id AS chat FROM telegram_chat").all()).toEqual([{ chat: 1 }]);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM telegram_link").get()).toEqual({ n: 0 });
});

test("a new link ends the one before; a chat another person links moves, with Approve off; a person's new chat replaces the old", async () => {
	const { r } = await telegramRig("ask", { link: false });
	addUser(r.db, "u2");
	const before = await makeLink(r.db, USER, NOW);
	const after = await makeLink(r.db, USER, NOW);
	expect(await useLink(r.db, before, CHAT, NOW)).toBeNull();
	expect(await useLink(r.db, after, CHAT, NOW)).toBe(USER);
	r.db.sqlite.prepare("UPDATE telegram_chat SET approve = 1").run();
	expect(await useLink(r.db, await makeLink(r.db, "u2", NOW), CHAT, NOW)).toBe("u2");
	const rows = () => r.db.sqlite.prepare("SELECT user_id AS userId, chat_id AS chat, approve FROM telegram_chat ORDER BY user_id").all();
	expect(rows()).toEqual([{ userId: "u2", chat: CHAT, approve: 0 }]);
	expect(await useLink(r.db, await makeLink(r.db, "u2", NOW), 77, NOW)).toBe("u2");
	expect(rows()).toEqual([{ userId: "u2", chat: 77, approve: 0 }]);
});

test("the webhook hears only Telegram with the secret, and only private chats", async () => {
	const { fake, chat } = await telegramRig("ask", { link: false });
	const status = { message_id: 1, date: 0, chat: { id: CHAT, type: "private", first_name: "Sam" }, from: { id: CHAT, is_bot: false, first_name: "Sam" }, text: "/status", entities: [{ type: "bot_command", offset: 0, length: 7 }] };
	expect(await chat.post({ message: status }, null)).toBe(401);
	expect(await chat.post({ message: status }, "not-the-secret")).toBe(401);
	expect(fake.calls).toEqual([]);
	expect(await chat.post({ message: { ...status, chat: { id: -100, type: "group", title: "Team" } } })).toBe(200);
	expect(fake.of("sendMessage")).toEqual([]);
	// A chat nobody linked is told how to link it, and nothing more.
	expect(await chat.say("/status")).toBe(200);
	expect(fake.messages.get(fake.last())?.text).toBe(SAY.notLinked);
	expect(fake.of("sendMessage")[0]?.body).toMatchObject({ chat_id: CHAT, protect_content: true, parse_mode: "HTML" });
});

test("/start with a link connects the chat; /stop and blocking the bot let it go", async () => {
	const { r, fake, chat } = await telegramRig();
	expect(fake.messages.get(fake.last())?.text).toBe(SAY.linked);
	expect(await telegramState(r.env, USER)).toEqual({ on: true, linked: true, linkedAt: NOW, asks: true, approve: false, alerts: true });
	await chat.say("/stop");
	expect((await telegramState(r.env, USER)).linked).toBe(false);
	await chat.link();
	expect((await telegramState(r.env, USER)).linked).toBe(true);
	const member = (status: string) => ({ status, user: BOT });
	await chat.post({ my_chat_member: { chat: { id: CHAT, type: "private", first_name: "Sam" }, from: { id: CHAT, is_bot: false, first_name: "Sam" }, date: 0, old_chat_member: member("member"), new_chat_member: { ...member("kicked"), until_date: 0 } } });
	expect((await telegramState(r.env, USER)).linked).toBe(false);
	// A link used once does nothing more.
	await chat.say("/start used-or-made-up");
	expect(fake.messages.get(fake.last())?.text).toBe(SAY.linkUsed);
});

test("a button counts only from the chat's own person, and a chat does nothing once its person may not sign in", async () => {
	const { r, fake, chat } = await telegramRig();
	await chat.say("/lock");
	const asked = fake.last();
	await chat.press(asked, "lock!", { from: 999 });
	expect(fake.of("answerCallbackQuery")).toEqual([]);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM setting WHERE paused_at IS NOT NULL").get()).toEqual({ n: 0 });
	r.env.SIGN_IN_ALLOW = "someone@else.example";
	await chat.press(asked, "lock!");
	expect(chat.answered()).toBe(SAY.notLinked);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM setting WHERE paused_at IS NOT NULL").get()).toEqual({ n: 0 });
});

test("the bot points itself at this copy with the derived secret", async () => {
	const { r, fake } = await telegramRig("ask", { link: false });
	expect(await ensureBot(r.env)).toBe("mailvalet_test_bot");
	expect(fake.of("setWebhook")[0]?.body).toEqual({ url: "https://mailvalet.test/telegram/webhook", secret_token: await webhookSecret(r.env), allowed_updates: ["message", "callback_query", "my_chat_member"] });
	expect(fake.of("setMyCommands")[0]?.body.commands).toContainEqual({ command: "pause", description: "Stop every agent now" });
	expect((await webhookSecret(r.env)).length).toBeGreaterThan(30);
});
