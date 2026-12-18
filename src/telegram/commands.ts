// What the bot does with what a chat sends: /start with a link's token ties the chat, the commands, and the buttons. Only private
// chats are heard, a button only from the chat's own person, and the rest only for a chat linked to a person who may still sign in.
import { type Bot, type Context, InlineKeyboard } from "grammy/web";
import { isPaused, lockAccount, setPaused } from "../auth/account.ts";
import { type Ask, ASK_COLUMNS, waitingCount } from "../asks/store.ts";
import type { Env } from "../core/env.ts";
import { callsToday } from "../guards/quota.ts";
import { countsOf } from "../panel/queries/counts.ts";
import { declineFromChat, hideDraft, postAsk, showDraft, yesFromChat } from "./asks.ts";
import { BUTTON, SAY } from "./copy.ts";
import { approvalsOf } from "./facts.ts";
import { bold } from "./format.ts";
import { type Chat, chatOf, forgetChat, unlinkChat, useLink } from "./link.ts";
import { editIn, sendTo } from "./send.ts";

/** Sends /waiting posts as messages; past it, a link to the panel. */
const WAITING_MAX = 5;
/** A send's buttons: what to do, and the ask's id. */
const ASK_BUTTON = /^(show|yes|no|hide):([\w-]{1,64})$/;

type Work = (ctx: Context, chat: Chat) => Promise<unknown>;

const confirm = (sure: string, data: string): InlineKeyboard => new InlineKeyboard().text(sure, data).text(BUTTON.cancel, "cancel");

async function status(env: Env, chat: Chat, now: number): Promise<void> {
	const [paused, waiting, counts, usage] = await Promise.all([isPaused(env.DB, chat.userId), waitingCount(env.DB, chat.userId, now), countsOf(env.DB, chat.userId, now), callsToday(env, chat.userId, now)]);
	const lines = [
		bold(paused ? "Agents are paused" : "Agents can work"),
		`Sends waiting for your yes: ${waiting}`,
		`Mailboxes to connect again: ${counts.broken}`,
		`Agents with access: ${counts.granted}`,
		`Calls today: ${usage.calls}${usage.limit === null ? "" : ` of ${usage.limit}`}`,
	];
	const keyboard = paused ? new InlineKeyboard().text(BUTTON.resume, "resume?") : new InlineKeyboard().text(BUTTON.pause, "pause");
	if (waiting > 0) keyboard.text(BUTTON.waiting, "waiting");
	await sendTo(env, chat.chatId, lines.join("\n"), keyboard);
}

async function waitingSends(env: Env, chat: Chat, now: number): Promise<void> {
	const { results } = await env.DB.prepare(`SELECT ${ASK_COLUMNS} FROM ask WHERE user_id = ?1 AND state = 'waiting' AND expires_at > ?2 ORDER BY created_at LIMIT ?3`).bind(chat.userId, now, WAITING_MAX).all<Ask>();
	if (results.length === 0) {
		await sendTo(env, chat.chatId, SAY.noneWaiting);
		return;
	}
	for (const ask of results) await postAsk(env, chat, ask, now);
	const more = (await waitingCount(env.DB, chat.userId, now)) - results.length;
	if (more > 0) await sendTo(env, chat.chatId, SAY.moreWaiting(more, approvalsOf(env)));
}

async function pause(env: Env, chat: Chat, now: number): Promise<void> {
	// A pause that already stands keeps the time it was set.
	if (!(await isPaused(env.DB, chat.userId))) await setPaused(env.DB, chat.userId, true, now);
	await sendTo(env, chat.chatId, SAY.paused, new InlineKeyboard().text(BUTTON.resume, "resume?"));
}

/** The message whose button was pressed now says `text`, without buttons. */
async function settlePressed(env: Env, ctx: Context, chat: Chat, text: string): Promise<void> {
	await ctx.answerCallbackQuery();
	const messageId = ctx.callbackQuery?.message?.message_id;
	if (messageId !== undefined) await editIn(env, chat.chatId, messageId, text);
}

export function routes(bot: Bot, env: Env, now: number): void {
	bot.use(async (ctx, next) => {
		if (ctx.chat?.type !== "private") return;
		if (ctx.callbackQuery && ctx.callbackQuery.from.id !== ctx.chat.id) return;
		await next();
	});
	// The person blocked the bot: the chat is let go, as /stop does.
	bot.on("my_chat_member", async (ctx) => {
		if (ctx.myChatMember.new_chat_member.status === "kicked") await forgetChat(env.DB, ctx.chat.id);
	});
	bot.command("start", async (ctx) => {
		const token = ctx.match.trim();
		if (token) {
			const userId = await useLink(env.DB, token, ctx.chat.id, now);
			await sendTo(env, ctx.chat.id, userId ? SAY.linked : SAY.linkUsed);
			return;
		}
		await sendTo(env, ctx.chat.id, (await chatOf(env, ctx.chat.id)) ? SAY.help : SAY.notLinked);
	});
	bot.command("help", (ctx) => sendTo(env, ctx.chat.id, SAY.help));

	const linked = (work: Work) => async (ctx: Context) => {
		const chat = ctx.chat ? await chatOf(env, ctx.chat.id) : null;
		if (chat) await work(ctx, chat);
		else if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: SAY.notLinked, show_alert: true });
		else if (ctx.chat) await sendTo(env, ctx.chat.id, SAY.notLinked);
	};
	bot.command("status", linked((_, chat) => status(env, chat, now)));
	bot.command("waiting", linked((_, chat) => waitingSends(env, chat, now)));
	bot.command("pause", linked((_, chat) => pause(env, chat, now)));
	bot.command("resume", linked((_, chat) => sendTo(env, chat.chatId, SAY.resumeSure, confirm(BUTTON.resumeSure, "resume!"))));
	bot.command("lock", linked((_, chat) => sendTo(env, chat.chatId, SAY.lockSure, confirm(BUTTON.lockSure, "lock!"))));
	bot.command("stop", linked(async (_, chat) => {
		await unlinkChat(env.DB, chat.userId);
		await sendTo(env, chat.chatId, SAY.stopped);
	}));

	const pressed = (work: Work) => linked(async (ctx, chat) => {
		await ctx.answerCallbackQuery();
		await work(ctx, chat);
	});
	bot.callbackQuery("pause", pressed((_, chat) => pause(env, chat, now)));
	bot.callbackQuery("waiting", pressed((_, chat) => waitingSends(env, chat, now)));
	bot.callbackQuery("resume?", pressed((_, chat) => sendTo(env, chat.chatId, SAY.resumeSure, confirm(BUTTON.resumeSure, "resume!"))));
	bot.callbackQuery("lock?", pressed((_, chat) => sendTo(env, chat.chatId, SAY.lockSure, confirm(BUTTON.lockSure, "lock!"))));
	bot.callbackQuery("resume!", linked(async (ctx, chat) => {
		await setPaused(env.DB, chat.userId, false, now);
		await settlePressed(env, ctx, chat, SAY.resumed);
	}));
	bot.callbackQuery("lock!", linked(async (ctx, chat) => {
		await lockAccount(env.DB, chat.userId, now);
		await settlePressed(env, ctx, chat, SAY.locked);
	}));
	bot.callbackQuery("cancel", linked((ctx, chat) => settlePressed(env, ctx, chat, SAY.cancelled)));
	bot.callbackQuery(ASK_BUTTON, linked(async (ctx, chat) => {
		const [, kind = "", askId = ""] = ctx.match as RegExpMatchArray;
		const messageId = ctx.callbackQuery?.message?.message_id ?? 0;
		if (kind === "yes") return yesFromChat(env, chat, askId, messageId, now, (text) => ctx.answerCallbackQuery({ text }));
		const said = kind === "show" ? await showDraft(env, chat, askId, messageId, now) : kind === "hide" ? await hideDraft(env, chat, askId, messageId, now) : await declineFromChat(env, chat, askId, now);
		await ctx.answerCallbackQuery(said ? { text: said } : undefined);
	}));
	bot.on("callback_query", (ctx) => ctx.answerCallbackQuery());
	bot.on("message", linked((_, chat) => sendTo(env, chat.chatId, SAY.unknown)));
}
