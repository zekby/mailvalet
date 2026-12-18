// Security alerts in the person's chat, with Alerts on: a mailbox that needs connecting again, a new browser sign-in, and a change a
// manager made. Names only, at most ALERTS_AN_HOUR. Whether one was delivered, so the caller can tell by email instead.
import { InlineKeyboard } from "grammy/web";
import type { Env } from "../core/env.ts";
import { mayTry } from "../guards/attempts.ts";
import { panelUrl } from "../tools/kit.ts";
import { telegramOn } from "./bot.ts";
import { BUTTON } from "./copy.ts";
import { bold, code } from "./format.ts";
import { chatOfUser } from "./link.ts";
import { sendTo } from "./send.ts";

const ALERTS_AN_HOUR = 10;

async function alert(env: Env, userId: string, now: number, text: string, keyboard: InlineKeyboard): Promise<boolean> {
	if (!telegramOn(env)) return false;
	const chat = await chatOfUser(env, userId);
	if (!chat?.alerts || !(await mayTry(env.DB, `tg-alert:${userId}`, ALERTS_AN_HOUR, now))) return false;
	return (await sendTo(env, chat.chatId, text, keyboard)).state === "delivered";
}

export const alertReconnect = (env: Env, userId: string, address: string, now: number): Promise<boolean> =>
	alert(
		env,
		userId,
		now,
		[bold("A mailbox needs connecting again"), `The mail server of ${code(address)} no longer takes the password or sign-in Mailvalet has for it.`, "Your agents cannot use it until you connect it again."].join("\n"),
		new InlineKeyboard().url(BUTTON.mailboxes, panelUrl(env, "mailboxes")),
	);

export const alertSignIn = (env: Env, userId: string, now: number): Promise<boolean> =>
	alert(env, userId, now, [bold("A new sign-in"), "A browser just signed in to your Mailvalet account. If that was not you, lock the account now."].join("\n"), new InlineKeyboard().text(BUTTON.lock, "lock?"));

/** A manager's call that gave something, or paused every agent. `tool`: the tool's name, which the code chose. */
export async function alertManager(env: Env, userId: string, managerId: string, tool: string, now: number): Promise<boolean> {
	if (!telegramOn(env)) return false;
	const name = (await env.DB.prepare("SELECT name FROM manager WHERE id = ?1 AND user_id = ?2").bind(managerId, userId).first<string>("name")) ?? "A manager";
	if (tool === "pause_agents") {
		return alert(env, userId, now, [bold("A manager paused every agent"), `${code(name)} paused every agent.`].join("\n"), new InlineKeyboard().text(BUTTON.resume, "resume?"));
	}
	return alert(env, userId, now, [bold("A manager changed something"), `${code(name)} ran ${code(tool)}.`].join("\n"), new InlineKeyboard().url(BUTTON.settings, panelUrl(env, "settings")));
}
