// A Telegram Bot API behind `fetch` for tests, and a person's chat on it: every call the bot made, each message as it reads now,
// and updates posted to the webhook as Telegram posts them. Other addresses go to the `fetch` it was put in front of.
import { setSystemTime } from "bun:test";
import { nowSeconds, type Env } from "../core/env.ts";
import type { Level } from "../grants/rules.ts";
import { handlers as app } from "../index.ts";
import { webhookSecret } from "../telegram/bot.ts";
import { makeLink } from "../telegram/link.ts";
import { NOW, type Rig, rig, USER } from "./mcp.ts";

export const BOT_TOKEN = "123456789:test-token-test-token-test-token";
/** The person's private chat; in a private chat its id is the person's. */
export const CHAT = 4242;
const API = "https://api.telegram.org";

export type BotCall = { method: string; body: Record<string, unknown> };
export type Shown = { chat: number; text: string; buttons: string[] };
export type FakeTelegram = {
	calls: BotCall[];
	/** Chats that blocked the bot: a call about one answers 403. */
	blocked: Set<number>;
	/** Bot API methods simulated as failing with 500. */
	fail: Set<string>;
	/** Optional hook called before handling a Bot API call, to simulate concurrent updates mid-flight. */
	onCall?: (method: string, body: Record<string, unknown>) => Promise<void> | void;
	/** Each message by its id, as it reads after the last edit. */
	messages: Map<number, Shown>;
	of: (method: string) => BotCall[];
	/** The id of the newest message. */
	last: () => number;
};

type Button = { text: string; callback_data?: string; url?: string };
const buttonsOf = (markup: unknown): string[] => ((markup as { inline_keyboard?: Button[][] } | undefined)?.inline_keyboard ?? []).flat().map((one) => one.callback_data ?? one.url ?? "");
const ok = (result: unknown): Response => Response.json({ ok: true, result });
const refused = (code: number, description: string): Response => Response.json({ ok: false, error_code: code, description }, { status: code });

export function fakeTelegram(): FakeTelegram {
	const before = globalThis.fetch;
	let next = 500;
	const fake: FakeTelegram = {
		calls: [],
		blocked: new Set(),
		fail: new Set(),
		messages: new Map(),
		of: (method) => fake.calls.filter((call) => call.method === method),
		last: () => next - 1,
	};
	globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.origin !== API) return before(input, init);
		const method = url.pathname.split("/").at(-1) ?? "";
		const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
		fake.calls.push({ method, body });
		await fake.onCall?.(method, body);
		if (fake.fail.has(method)) return refused(500, "Internal Server Error: simulated failure");
		const chat = Number(body.chat_id);
		if (fake.blocked.has(chat)) return refused(403, "Forbidden: bot was blocked by the user");
		if (method === "getMe") return ok({ id: 1, is_bot: true, first_name: "Mailvalet", username: "mailvalet_test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false });
		if (method === "sendMessage") {
			const id = next++;
			fake.messages.set(id, { chat, text: String(body.text), buttons: buttonsOf(body.reply_markup) });
			return ok({ message_id: id, date: 0, chat: { id: chat, type: "private", first_name: "Sam" }, text: body.text });
		}
		if (method === "editMessageText") {
			const id = Number(body.message_id);
			if (fake.messages.get(id)?.chat !== chat) return refused(400, "Bad Request: message to edit not found");
			fake.messages.set(id, { chat, text: String(body.text), buttons: buttonsOf(body.reply_markup) });
			return ok({ message_id: id, date: 0, chat: { id: chat, type: "private", first_name: "Sam" }, text: body.text });
		}
		return ok(true);
	}) as typeof fetch;
	return fake;
}

export type TestChat = {
	/** Posts an update to the webhook; the answer's status. `secret` null: no secret header; left out: the right one. */
	post: (update: Record<string, unknown>, secret?: string | null) => Promise<number>;
	say: (text: string, chatId?: number) => Promise<number>;
	/** A button of a message in `chat` (CHAT), pressed by `from` (the chat's own person). */
	press: (messageId: number, data: string, as?: { from?: number; chat?: number }) => Promise<number>;
	/** Links CHAT to USER as Settings and /start do. */
	link: () => Promise<void>;
	/** What the last press was answered with. */
	answered: () => string | undefined;
};

let updates = 1;

export function telegramChat(env: Env, fake: FakeTelegram): TestChat {
	const post: TestChat["post"] = async (update, secret) => {
		const given = secret === undefined ? await webhookSecret(env) : secret;
		const headers: Record<string, string> = { "content-type": "application/json", ...(given === null ? {} : { "x-telegram-bot-api-secret-token": given }) };
		const request = new Request(`${env.PUBLIC_URL}/telegram/webhook`, { method: "POST", headers, body: JSON.stringify({ update_id: updates++, ...update }) });
		return (await app.fetch(request, env)).status;
	};
	const chat = (id: number) => ({ id, type: "private", first_name: "Sam" });
	const person = (id: number) => ({ id, is_bot: false, first_name: "Sam" });
	const command = (text: string) => (text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: (text.split(" ")[0] ?? "").length }] } : {});
	const say: TestChat["say"] = (text, chatId = CHAT) => post({ message: { message_id: updates, date: 0, chat: chat(chatId), from: person(chatId), text, ...command(text) } });
	const press: TestChat["press"] = (messageId, data, as = {}) =>
		post({ callback_query: { id: `press-${updates}`, from: person(as.from ?? as.chat ?? CHAT), chat_instance: "chat", data, message: { message_id: messageId, date: 0, chat: chat(as.chat ?? CHAT), text: "" } } });
	const link = async () => {
		await say(`/start ${await makeLink(env.DB, USER, nowSeconds())}`);
	};
	const answered = () => fake.of("answerCallbackQuery").at(-1)?.body.text as string | undefined;
	return { post, say, press, link, answered };
}

/**
 * The MCP rig with a bot, its clock at NOW (call `setSystemTime()` after), and the person's chat; linked unless told not to.
 * `fake` sits in front of the rig's JMAP server.
 */
export async function telegramRig(level: Level | null = "ask", { link = true }: { link?: boolean } = {}): Promise<{ r: Rig; fake: FakeTelegram; chat: TestChat }> {
	setSystemTime(new Date(NOW * 1000));
	const r = await rig(level, {}, { TELEGRAM_BOT_TOKEN: BOT_TOKEN });
	const fake = fakeTelegram();
	const chat = telegramChat(r.env, fake);
	if (link) await chat.link();
	return { r, fake, chat };
}
