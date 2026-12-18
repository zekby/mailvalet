// Settings over /api/panel: linking and Approve take a recent sign-in, turning things off never does, and the state names no chat.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { deleteAccount } from "../auth/account.ts";
import { json, signIn, world } from "../testing/app.ts";
import { BOT_TOKEN } from "../testing/telegram.ts";

afterEach(() => setSystemTime());

const EMAIL = "sam@example.com";
const RECENT_PASSED_MS = 16 * 60 * 1000;

test("Settings: link and Approve take a recent sign-in, the switches and Disconnect do not, and the state names no chat", async () => {
	const w = world({ TELEGRAM_BOT_TOKEN: BOT_TOKEN });
	const cookie = await signIn(w, EMAIL);
	const userId = w.db.sqlite.prepare(`SELECT id FROM "user" WHERE email = ?`).get(EMAIL) as { id: string };
	const state = async () => ((await (await w.ask("/api/panel/state", { headers: { cookie } })).json()) as { telegram: unknown }).telegram;
	// A copy on http://localhost has no Telegram: Telegram posts only to https.
	expect(await state()).toEqual({ on: false, linked: false, linkedAt: null, asks: true, approve: false, alerts: true });
	expect((await w.ask("/api/panel/telegram/link", json(cookie, "POST"))).status).toBe(404);
	w.db.sqlite.prepare("INSERT INTO telegram_chat (user_id, chat_id, linked_at) VALUES (?, 4242, 7)").run(userId.id);
	expect(await state()).toEqual({ on: false, linked: true, linkedAt: 7, asks: true, approve: false, alerts: true });
	setSystemTime(new Date(Date.now() + RECENT_PASSED_MS));
	expect((await w.ask("/api/panel/telegram/link", json(cookie, "POST"))).status).toBe(403);
	expect((await w.ask("/api/panel/telegram", json(cookie, "PUT", { approve: true }))).status).toBe(403);
	expect((await w.ask("/api/panel/telegram", json(cookie, "PUT", { asks: false, alerts: false }))).status).toBe(204);
	expect(await state()).toMatchObject({ linked: true, asks: false, approve: false, alerts: false });
	expect(JSON.stringify(await state())).not.toContain("4242");
	expect((await w.ask("/api/panel/telegram", json(cookie, "DELETE"))).status).toBe(204);
	expect(await state()).toMatchObject({ linked: false });
});

test("deleting the account removes its chat, links and kept messages", async () => {
	const w = world({ TELEGRAM_BOT_TOKEN: BOT_TOKEN });
	await signIn(w, EMAIL);
	const { id } = w.db.sqlite.prepare(`SELECT id FROM "user" WHERE email = ?`).get(EMAIL) as { id: string };
	w.db.sqlite.prepare("INSERT INTO telegram_chat (user_id, chat_id, linked_at) VALUES (?, 4242, 0)").run(id);
	w.db.sqlite.prepare("INSERT INTO telegram_link (token_hash, user_id, expires_at) VALUES ('hash', ?, 0)").run(id);
	w.db.sqlite.prepare("INSERT INTO telegram_message (ask_id, user_id, chat_id, message_id) VALUES ('ask1', ?, 4242, 1)").run(id);
	await deleteAccount(w.env, id, EMAIL);
	for (const table of ["telegram_chat", "telegram_link", "telegram_message"]) expect(w.db.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
});
