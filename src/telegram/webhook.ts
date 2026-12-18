// POST /telegram/webhook: what the bot's chats sent, posted by Telegram. The secret header is checked before the update is read.
// The update then runs to its end in this request, a send included, so the chat is told how it ended before Telegram is answered.
import type { Update } from "grammy/types";
import type { Context } from "hono";
import { type Env, nowSeconds } from "../core/env.ts";
import { logFailure } from "../core/logs.ts";
import { botFor, botInfo, secretHolds, telegramOn } from "./bot.ts";
import { routes } from "./commands.ts";

const SECRET_HEADER = "x-telegram-bot-api-secret-token";

const isUpdate = (sent: unknown): sent is Update => typeof sent === "object" && sent !== null && typeof (sent as { update_id?: unknown }).update_id === "number";

export async function telegramWebhook(c: Context<{ Bindings: Env }>): Promise<Response> {
	if (!telegramOn(c.env)) return c.body(null, 404);
	if (!(await secretHolds(c.env, c.req.header(SECRET_HEADER) ?? ""))) return c.body(null, 401);
	const sent: unknown = await c.req.json().catch(() => null);
	if (!isUpdate(sent)) return c.body(null, 400);
	const bot = botFor(c.env, await botInfo(c.env));
	routes(bot, c.env, nowSeconds());
	// Reported, and Telegram is answered all the same: an update it posted again would fail the same way.
	await bot.handleUpdate(sent).catch((error: unknown) => logFailure("telegram_update_failed", error));
	return c.body(null, 200);
}
