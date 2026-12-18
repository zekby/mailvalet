// Every message to a chat goes through here: HTML, no link previews, and a new message protected from forwarding and saving. A
// chat that blocked the bot or is gone is forgotten at once. Nothing throws: the caller is told how it went.
import { GrammyError, type InlineKeyboard } from "grammy/web";
import type { Env } from "../core/env.ts";
import { logFailure } from "../core/logs.ts";
import { botFor } from "./bot.ts";
import { forgetChat } from "./link.ts";

export type Told = { state: "delivered"; messageId: number } | { state: "failed" | "gone" };
/** `missing`: the message is no longer in the chat. */
export type Edited = "edited" | "missing" | "failed" | "gone";

const FORBIDDEN = 403;
const BAD_REQUEST = 400;
const SHOWN = { parse_mode: "HTML", link_preview_options: { is_disabled: true } } as const;
const CHAT_GONE = /chat not found|user is deactivated/i;
const UNCHANGED = /message is not modified/i;
const MISSING = /message to edit not found|message can't be edited/i;

const isGone = (error: GrammyError): boolean => error.error_code === FORBIDDEN || (error.error_code === BAD_REQUEST && CHAT_GONE.test(error.description));

async function failedWith(env: Env, chatId: number, error: unknown, method: string): Promise<"failed" | "gone"> {
	if (error instanceof GrammyError && isGone(error)) {
		await forgetChat(env.DB, chatId);
		return "gone";
	}
	logFailure("telegram_failed", error, { method, ...(error instanceof GrammyError ? { status: error.error_code } : {}) });
	return "failed";
}

export async function sendTo(env: Env, chatId: number, text: string, keyboard?: InlineKeyboard): Promise<Told> {
	try {
		const sent = await botFor(env).api.sendMessage(chatId, text, { ...SHOWN, protect_content: true, ...(keyboard ? { reply_markup: keyboard } : {}) });
		return { state: "delivered", messageId: sent.message_id };
	} catch (error) {
		return { state: await failedWith(env, chatId, error, "sendMessage") };
	}
}

/** Replaces a message's text; without `keyboard` its buttons go too. */
export async function editIn(env: Env, chatId: number, messageId: number, text: string, keyboard?: InlineKeyboard): Promise<Edited> {
	try {
		await botFor(env).api.editMessageText(chatId, messageId, text, { ...SHOWN, ...(keyboard ? { reply_markup: keyboard } : {}) });
		return "edited";
	} catch (error) {
		if (error instanceof GrammyError && UNCHANGED.test(error.description)) return "edited";
		if (error instanceof GrammyError && MISSING.test(error.description)) return "missing";
		return failedWith(env, chatId, error, "editMessageText");
	}
}
