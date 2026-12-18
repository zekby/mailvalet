// The Telegram bot of this copy: whether it is on, the client every Bot API call goes through, the webhook's secret, and the
// bot's own profile (webhook, commands, descriptions), which the Worker sets itself.
import { Bot } from "grammy/web";
import type { BotFullInfo } from "grammy/types";
import { macHolds, macKey, macOf } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { BOT_PROFILE, COMMANDS } from "./copy.ts";

export const WEBHOOK_PATH = "/telegram/webhook";
/** What Telegram posts to the webhook: messages, button presses, and the bot being blocked or let back in. */
const UPDATES = ["message", "callback_query", "my_chat_member"] as const;
/** A Bot API call that takes longer is given up: a notice then goes by email. */
const CALL_SECONDS = 10;
/** The webhook secret is a MAC of its own use of TOKEN_KEY (src/core/crypto.ts), so no secret is added to set it. */
const SECRET_USE = "telegram webhook";
const SECRET_OF = "secret token";

/** Telegram posts only to https, so a copy on http://localhost has no Telegram. */
export const telegramOn = (env: Pick<Env, "TELEGRAM_BOT_TOKEN" | "PUBLIC_URL">): boolean => Boolean(env.TELEGRAM_BOT_TOKEN) && env.PUBLIC_URL.startsWith("https://");

/** A client for one use. Made anew each time, so it fetches through whatever `fetch` is now (src/server/egress.ts). */
export const botFor = (env: Env, me?: BotFullInfo): Bot => new Bot(env.TELEGRAM_BOT_TOKEN ?? "", { botInfo: me, client: { timeoutSeconds: CALL_SECONDS } });

/** What Telegram must send in X-Telegram-Bot-Api-Secret-Token: base64url, as Telegram allows. */
export const webhookSecret = async (env: Env): Promise<string> => macOf(await macKey(env.TOKEN_KEY, SECRET_USE), SECRET_OF);

/** Whether a webhook post carries the secret, compared in constant time. */
export const secretHolds = async (env: Env, given: string): Promise<boolean> => given.length > 0 && macHolds(await macKey(env.TOKEN_KEY, SECRET_USE), SECRET_OF, given);

/** Who the bot is, asked of Telegram once per token while this isolate lives. */
const known = new Map<string, BotFullInfo>();

export async function botInfo(env: Env): Promise<BotFullInfo> {
	const token = env.TELEGRAM_BOT_TOKEN ?? "";
	const kept = known.get(token);
	if (kept) return kept;
	const me = await botFor(env).api.getMe();
	known.set(token, me);
	return me;
}

/** Points the bot at this copy and sets what it shows of itself; its username. Run when a link is made, and by the daily sweep. */
export async function ensureBot(env: Env): Promise<string> {
	const me = await botInfo(env);
	const { api } = botFor(env, me);
	await api.setWebhook(`${env.PUBLIC_URL}${WEBHOOK_PATH}`, { secret_token: await webhookSecret(env), allowed_updates: [...UPDATES] });
	await api.setMyCommands(COMMANDS);
	await api.setMyDescription(BOT_PROFILE.description);
	await api.setMyShortDescription(BOT_PROFILE.short);
	if (!me.username) throw new Error("Telegram bot has no username.");
	return me.username;
}
