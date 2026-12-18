// Linking a chat to a person, and the person's Telegram switches. A link is a one-use token made in Settings, of which only the
// SHA-256 is kept; opening it in Telegram ties the chat that opened it. One chat per person, one person per chat.
import { maySignIn } from "../auth/allow.ts";
import { randomId, sha256 } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { telegramOn } from "./bot.ts";

export const LINK_MINUTES = 30;

export type Switches = { asks: boolean; approve: boolean; alerts: boolean };
/** A linked chat and its person's switches. */
export type Chat = Switches & { userId: string; chatId: number };
/** What the panel is told: never the chat's id. `on`: this copy has a bot. */
export type TelegramState = Switches & { on: boolean; linked: boolean; linkedAt: number | null };

type Row = { userId: string; chatId: number; asks: number; approve: number; alerts: number; email: string };
const CHAT = `SELECT c.user_id AS userId, c.chat_id AS chatId, c.asks, c.approve, c.alerts, u.email FROM telegram_chat c JOIN "user" u ON u.id = c.user_id`;

/** A chat whose person may still sign in (SIGN_IN_ALLOW): one taken off the list hears nothing and does nothing. */
const allowed = (env: Env, row: Row | null): Chat | null =>
	row && maySignIn(env, row.email) ? { userId: row.userId, chatId: row.chatId, asks: row.asks === 1, approve: row.approve === 1, alerts: row.alerts === 1 } : null;

export const chatOf = async (env: Env, chatId: number): Promise<Chat | null> => allowed(env, await env.DB.prepare(`${CHAT} WHERE c.chat_id = ?1`).bind(chatId).first<Row>());

export const chatOfUser = async (env: Env, userId: string): Promise<Chat | null> => allowed(env, await env.DB.prepare(`${CHAT} WHERE c.user_id = ?1`).bind(userId).first<Row>());

/** A new link for the person; the ones made before stop working. The token, for the link only. */
export async function makeLink(db: D1Database, userId: string, now: number): Promise<string> {
	const token = randomId();
	await db.batch([
		db.prepare("DELETE FROM telegram_link WHERE user_id = ?1").bind(userId),
		db.prepare("INSERT INTO telegram_link (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)").bind(await sha256(token), userId, now + LINK_MINUTES * 60),
	]);
	return token;
}

const VALID = "SELECT user_id FROM telegram_link WHERE token_hash = ?1 AND expires_at > ?3";

/**
 * Ties the chat to the person whose link it is, in one transaction, so a link opened twice ties once. A chat another person had
 * moves; the person's chat before is let go, and Approve starts off again in the new one. Their id; null for a link used or late.
 */
export async function useLink(db: D1Database, token: string, chatId: number, now: number): Promise<string | null> {
	const hash = await sha256(token);
	const [, , used] = await db.batch([
		db.prepare(`DELETE FROM telegram_chat WHERE chat_id = ?2 AND EXISTS (${VALID}) AND user_id <> (${VALID})`).bind(hash, chatId, now),
		db
			.prepare(`INSERT INTO telegram_chat (user_id, chat_id, linked_at) SELECT user_id, ?2, ?3 FROM telegram_link WHERE token_hash = ?1 AND expires_at > ?3
				ON CONFLICT (user_id) DO UPDATE SET chat_id = excluded.chat_id, linked_at = excluded.linked_at, approve = 0`)
			.bind(hash, chatId, now),
		db.prepare("DELETE FROM telegram_link WHERE token_hash = ?1 RETURNING user_id AS userId, expires_at AS expiresAt").bind(hash),
	]);
	const link = used?.results[0] as { userId: string; expiresAt: number } | undefined;
	return link && link.expiresAt > now ? link.userId : null;
}

/** The chat blocked the bot or is gone. */
export async function forgetChat(db: D1Database, chatId: number): Promise<void> {
	await db.prepare("DELETE FROM telegram_chat WHERE chat_id = ?1").bind(chatId).run();
}

export async function unlinkChat(db: D1Database, userId: string): Promise<boolean> {
	const { meta } = await db.prepare("DELETE FROM telegram_chat WHERE user_id = ?1").bind(userId).run();
	return meta.changes > 0;
}

/** Changes the switches given; false when no chat is linked. */
export async function setSwitches(db: D1Database, userId: string, to: Partial<Switches>): Promise<boolean> {
	const bit = (value: boolean | undefined): number | null => (value === undefined ? null : Number(value));
	const { meta } = await db
		.prepare("UPDATE telegram_chat SET asks = coalesce(?2, asks), approve = coalesce(?3, approve), alerts = coalesce(?4, alerts) WHERE user_id = ?1")
		.bind(userId, bit(to.asks), bit(to.approve), bit(to.alerts))
		.run();
	return meta.changes > 0;
}

export async function telegramState(env: Env, userId: string): Promise<TelegramState> {
	const on = telegramOn(env);
	const row = await env.DB.prepare("SELECT asks, approve, alerts, linked_at AS linkedAt FROM telegram_chat WHERE user_id = ?1").bind(userId).first<{ asks: number; approve: number; alerts: number; linkedAt: number }>();
	if (!row) return { on, linked: false, linkedAt: null, asks: true, approve: false, alerts: true };
	return { on, linked: true, linkedAt: row.linkedAt, asks: row.asks === 1, approve: row.approve === 1, alerts: row.alerts === 1 };
}
