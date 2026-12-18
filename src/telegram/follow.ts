// A send's chat message follows its answer, wherever it was given: the chat, the panel, a manager, the agent taking it back, or
// time. It is edited down to how the send ended, with nothing of its draft, and forgotten. A draft shown longer than
// SHOWN_MINUTES is hidden again, and so is one the person changed in the panel. An edit that fails is tried again by the minute cron.
import { type Ask, ASK_COLUMNS, BY_MANAGER, EXPIRED } from "../asks/store.ts";
import type { Env } from "../core/env.ts";
import { telegramOn } from "./bot.ts";
import { ENDED } from "./copy.ts";
import { approvalsOf, factsOf, SHOWN_MINUTES } from "./facts.ts";
import { askButtons, askSummary, endedView } from "./format.ts";
import { chatOfUser } from "./link.ts";
import { editIn } from "./send.ts";

/** Messages one run of the minute cron edits. */
const FOLLOW_MAX = 50;

const ASK_OF = ASK_COLUMNS.split(", ")
	.map((column) => `a.${column}`)
	.join(", ");
const FOLLOWED = `SELECT t.ask_id AS askId, t.chat_id AS chatId, t.message_id AS messageId, t.shown_at AS shownAt, ${ASK_OF} FROM telegram_message t LEFT JOIN ask a ON a.id = t.ask_id`;

/** A kept message and its send; the send's columns are null when the send is gone. */
type Row = { askId: string; chatId: number; messageId: number; shownAt: number | null } & (Ask | { [K in keyof Ask]: null });

/** How the send ended, in the words its message gets; null while it waits or is being sent. */
export function endedOf(ask: Ask | null, now: number): { word: string; reason: string | null } | null {
	if (!ask) return { word: ENDED.dropped, reason: null };
	if (ask.state === "running") return null;
	if (ask.state === "waiting") return ask.expiresAt <= now ? { word: ENDED.expired, reason: null } : null;
	if (ask.state === "sent") return { word: ENDED.sent, reason: ask.reason };
	if (ask.state === "failed") return { word: ENDED.failed, reason: ask.reason };
	if (ask.withdrawnAt !== null) return { word: ENDED.withdrawn, reason: null };
	if (ask.reason === EXPIRED) return { word: ENDED.expired, reason: null };
	return { word: ask.reason === BY_MANAGER ? ENDED.byManager : ENDED.declined, reason: null };
}

const askOf = (row: Row): Ask | null => (row.id === null ? null : (row as Ask));

async function settle(env: Env, row: Row, now: number): Promise<void> {
	const ask = askOf(row);
	const ended = endedOf(ask, now);
	const kept = [row.askId, row.messageId] as const;
	if (ended) {
		const edited = await editIn(env, row.chatId, row.messageId, endedView(ended.word, ask ? await factsOf(env.DB, ask) : null, ended.reason));
		if (edited !== "failed") await env.DB.prepare("DELETE FROM telegram_message WHERE ask_id = ?1 AND message_id = ?2").bind(...kept).run();
		return;
	}
	if (!ask || row.shownAt === null || row.shownAt > now - SHOWN_MINUTES * 60) return;
	const chat = await chatOfUser(env, ask.userId);
	const edited = await editIn(env, row.chatId, row.messageId, askSummary(await factsOf(env.DB, ask), now), askButtons(ask.id, chat?.approve ?? false, approvalsOf(env)));
	if (edited !== "failed") await env.DB.prepare("UPDATE telegram_message SET shown_at = NULL WHERE ask_id = ?1 AND message_id = ?2").bind(...kept).run();
}

/** The message of one send, after an answer: told how it ended, if it did. */
export async function followAsk(env: Env, askId: string, now: number): Promise<void> {
	if (!telegramOn(env)) return;
	const row = await env.DB.prepare(`${FOLLOWED} WHERE t.ask_id = ?1`).bind(askId).first<Row>();
	if (row) await settle(env, row, now);
}

/** A draft the person changed in the panel: put away in the chat if shown there, so a yes there waits until the new one is shown. */
export async function hideChanged(env: Env, askId: string, now: number): Promise<void> {
	if (!telegramOn(env)) return;
	const row = await env.DB.prepare(`${FOLLOWED} WHERE t.ask_id = ?1 AND t.shown_at IS NOT NULL`).bind(askId).first<Row>();
	const ask = row ? askOf(row) : null;
	if (!row || !ask) return;
	// Cleared before the edit of the message, which may fail: the old text never counts as shown again.
	await env.DB.prepare("UPDATE telegram_message SET shown_at = NULL WHERE ask_id = ?1").bind(askId).run();
	const chat = await chatOfUser(env, ask.userId);
	await editIn(env, row.chatId, row.messageId, askSummary(await factsOf(env.DB, ask), now), askButtons(ask.id, chat?.approve ?? false, approvalsOf(env)));
}

/** The minute cron: messages of sends that ended, or ran out of time, and drafts shown too long. */
export async function followAsks(env: Env, now: number): Promise<void> {
	if (!telegramOn(env)) return;
	const { results } = await env.DB.prepare(
		`${FOLLOWED} WHERE a.id IS NULL OR a.state IN ('sent', 'declined', 'failed') OR (a.state = 'waiting' AND (a.expires_at <= ?1 OR t.shown_at <= ?2)) LIMIT ${FOLLOW_MAX}`,
	)
		.bind(now, now - SHOWN_MINUTES * 60)
		.all<Row>();
	for (const row of results) await settle(env, row, now);
}
